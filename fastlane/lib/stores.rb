# frozen_string_literal: true
require_relative 'cloud_reservations'
require 'base64'
require 'open3'

module AegisRelease
  # A process lock plus an immutable intent survives a lost network response. Never
  # retry a possibly completed mutation just because the client did not see success.
  class Journal
    def initialize(request, digest)
      @request, @digest = request, digest
    end

    def perform(operation, parameters = {}, uploaded_ipa: nil)
      root = @request.directory
      lock_path = AegisRelease.real_path!(File.join(root, '.store.lock'))
      File.open(lock_path, File::RDWR | File::CREAT, 0o600) do |lock|
        AegisRelease.require!(lock.flock(File::LOCK_EX | File::LOCK_NB), 'Another store stage is running for this package')
        Receipt.verify(@request, @digest)
        intent = @request.identity.merge('manifestSha256' => @digest, 'operation' => operation, 'parameters' => parameters)
        started = File.join(root, "#{operation}-started.json")
        finished = File.join(root, "#{operation}-result.json")
        if File.exist?(finished)
          result = JSON.parse(File.read(AegisRelease.file!(finished)))
          AegisRelease.require!(result['intent'] == intent, 'Completed stage has different parameters; inspect status before changing destinations')
          durable('upload-check') if operation == 'apple-upload' && result['durableRecordSchema']
          return result.fetch('result')
        end
        AegisRelease.require!(!File.exist?(started), 'Earlier store stage has an unknown outcome. Run status and reconcile with the store; automatic retries are disabled')
        AegisRelease.write_new(started, intent.merge('startedAt' => Time.now.utc.iso8601, 'outcome' => 'unknown'))
        durable('upload-start') if operation == 'apple-upload'
        result = yield
        terminal = {'intent' => intent, 'result' => result, 'completedAt' => Time.now.utc.iso8601}
        terminal['durableRecordSchema'] = 'ios-product-delivery-v1' if operation == 'apple-upload'
        AegisRelease.write_new(finished, terminal)
        if operation == 'apple-upload'
          options = uploaded_ipa ? ['--uploaded-ipa', uploaded_ipa] : []
          durable('upload-result', *options)
        end
        result
      end
    end

    def durable(operation, *options)
      AegisRelease.command('python3', File.join(@request.root, 'scripts/release/ios-durable.py'),
                           operation, '--directory', @request.directory, *options, cwd: @request.root)
    end

    def prepare_manual_transfer
      proof = durable('upload-authorize').strip
      -> { durable('upload-check-local', '--local-proof', proof) }
    end
  end

  class AppleStore
    def initialize(request, fastlane, api: nil, app_id: nil, admission: nil)
      @request, @fastlane, @http, @app_id, @admission = request, fastlane, api, app_id, admission
    end

    def authenticate
      require 'spaceship'
      key = { key_id: ENV.fetch('AEGIS_ASC_KEY_ID'), issuer_id: ENV.fetch('AEGIS_ASC_ISSUER_ID') }
      if ENV['AEGIS_ASC_KEY_PATH'].to_s != ''
        path = AegisRelease.file!(File.realpath(ENV.fetch('AEGIS_ASC_KEY_PATH')))
        AegisRelease.require!((File.stat(path).mode & 0o077).zero?, 'ASC key file must be private (mode 600)')
        key[:key_filepath] = path
      else
        key.merge!(key_content: ENV.fetch('AEGIS_ASC_KEY_BASE64'), is_key_content_base64: true)
      end
      @api_key = @fastlane.app_store_connect_api_key(**key)
      @app = Spaceship::ConnectAPI::App.find(APP_ID)
      AegisRelease.require!(@app && @app.bundle_id == APP_ID, 'ASC application not found for the exact bundle ID')
      @http ||= AscApi.new(token: Spaceship::ConnectAPI.token, before_mutation: @admission)
    end

    def upload_files(id)
      AegisRelease.require!(/\A[0-9a-fA-F-]{36}\z/.match?(id), 'Invalid build upload identity')
      @http.collection("buildUploads/#{id}/buildUploadFiles").fetch('data')
    end

    def upload(ipa, cloud_reservations: nil, source: nil)
      if cloud_reservations
        CloudReservations.verify!(self, @request, source, cloud_reservations)
      else
        AegisRelease.require!(exact_build.nil? && upload_records.empty?, 'ASC already contains this build or upload; inspect status instead of uploading again')
      end
      @admission&.call
      @fastlane.upload_to_testflight(api_key: @api_key, app_identifier: APP_ID, ipa: ipa,
                                    skip_submission: true, skip_waiting_for_build_processing: true,
                                    distribute_external: false)
      upload_result
    end

    def upload_manual_delivery(ipa, expected_sha256, prepare_transfer: nil, authorize_transfer: nil)
      require_manual_delivery_unoccupied!
      @admission&.call
      name = "Aegis-#{@request.profile}-#{@request.version}-#{@request.build}-ios.ipa"
      AegisRelease.require!(File.basename(ipa) == name, 'Unexpected iOS upload filename')
      key_id, issuer, key = @api_key.values_at(:key_id, :issuer_id, :key)
      AegisRelease.require!(/\A[A-Za-z0-9]{1,64}\z/.match?(key_id) && /\A[0-9a-fA-F-]{36}\z/.match?(issuer),
                            'Manual delivery requires the Store environment API key and issuer')
      key = Base64.strict_decode64(key) if @api_key[:is_key_content_base64]
      # altool uploads the verified snapshot with its formal name and leaves
      # submission and distribution to their own stages.
      # GitHub Actions cleans RUNNER_TEMP at job boundaries even if Ruby cannot unwind.
      runner_temp = File.realpath(ENV.fetch('RUNNER_TEMP'))
      check_upload_path!(runner_temp, forbidden_mode: 0o022)
      Dir.mktmpdir("aegis-ios-asc-#{@request.run_id}-", runner_temp) do |directory|
        check_upload_path!(directory, forbidden_mode: 0o077)
        key_path = File.join(directory, "AuthKey_#{key_id}.p8")
        File.open(key_path, File::WRONLY | File::CREAT | File::EXCL, 0o600) { |file| file.write(key) }
        snapshot = File.join(directory, name)
        identity = copy_ipa_snapshot(ipa, snapshot)
        snapshot_identity = ipa_file_identity(File.lstat(snapshot))
        AegisRelease.require!(AegisRelease.digest(snapshot) == expected_sha256, 'IPA snapshot differs from the sealed digest')
        check_snapshot = lambda do
          check_upload_path!(runner_temp, forbidden_mode: 0o022)
          check_upload_path!(directory, forbidden_mode: 0o077)
          info = check_upload_path!(snapshot, forbidden_mode: 0o077, file: true)
          AegisRelease.require!(ipa_file_identity(info) == snapshot_identity, 'IPA snapshot changed after verification')
        end
        check_staged_ipas = lambda do
          check_snapshot.call
          AegisRelease.file!(ipa)
          AegisRelease.require!(ipa_file_identity(File.lstat(ipa)) == identity, 'Original IPA bytes changed after staging')
        end
        transfer = lambda do
          local_check = prepare_transfer&.call
          (authorize_transfer || @admission)&.call
          local_check&.call
          check_staged_ipas.call
          AegisRelease.command('xcrun', 'altool', '--upload-app', '-f', snapshot, '-t', 'ios',
                               '--apiKey', key_id, '--apiIssuer', issuer, '--p8-file-path', key_path,
                               '--output-format', 'json', cwd: @request.root)
          check_snapshot.call
          upload_result
        end
        # Staging can take time. Refresh Apple and source admission before creating the intent.
        require_manual_delivery_unoccupied!
        @admission&.call
        check_staged_ipas.call
        yield transfer, snapshot
      end
    end

    def check_upload_path!(path, forbidden_mode:, file: false)
      AegisRelease.real_path!(path)
      info = File.lstat(path)
      expected_type = file ? info.file? && info.nlink == 1 : info.directory?
      AegisRelease.require!(expected_type && info.uid == Process.uid && (info.mode & forbidden_mode).zero?,
                            'Store upload needs runner-owned temporary storage and a private snapshot')
      if RUBY_PLATFORM.include?('darwin')
        permissions, status = Open3.capture2('/bin/ls', '-lde', '--', path)
        AegisRelease.require!(status.success? && permissions.lines.drop(1).none? { |line| /\A\s*\d+:\s/.match?(line) },
                              'Store upload needs temporary paths without extended ACLs')
      end
      info
    end
    private :check_upload_path!

    def require_manual_delivery_unoccupied!
      inventory = manual_delivery_inventory
      AegisRelease.require!(inventory['buildId'].nil? && inventory.fetch('uploads').empty?,
                            'ASC already contains this iOS build or upload; reconcile read-only')
    end
    private :require_manual_delivery_unoccupied!

    def copy_ipa_snapshot(ipa, snapshot)
      File.open(AegisRelease.file!(ipa), File::RDONLY | File::NOFOLLOW | File::NONBLOCK) do |input|
        input.binmode
        identity = ipa_file_identity(input.stat)
        File.open(snapshot, File::WRONLY | File::CREAT | File::EXCL, 0o400) do |output|
          output.binmode
          IO.copy_stream(input, output)
          output.chmod(0o400)
        end
        identity
      end
    end
    private :copy_ipa_snapshot

    def ipa_file_identity(info)
      AegisRelease.require!(info.file?, 'Upload IPA must be a regular file')
      [info.dev, info.ino, info.size, info.mtime, info.ctime]
    end
    private :ipa_file_identity

    def upload_result
      { 'status' => 'uploaded_processing_unverified', 'appId' => app_id, 'reviewSubmitted' => false }
    end
    private :upload_result

    def submit
      ready_build
      # Store listing, privacy, review contact and compliance are operator-owned.
      # Do not fabricate answers, change version trains or overwrite listing data.
      version = @app.get_edit_app_store_version(platform: 'IOS')
      AegisRelease.require!(version && version.version_string == @request.version, 'Prepare this exact App Store version and its metadata in ASC before submitting')
      AegisRelease.require!(!@app.get_in_progress_review_submission(platform: 'IOS'), 'Another App Review is already in progress')
      # deliver skips release-type changes when skip_metadata is true.
      @admission&.call
      version.update(attributes: { releaseType: 'MANUAL' }) unless version.release_type == 'MANUAL'
      @admission&.call
      @fastlane.upload_to_app_store(api_key: @api_key, app_identifier: APP_ID,
                                   app_version: @request.version, build_number: @request.build,
                                   skip_binary_upload: true, skip_metadata: true, skip_screenshots: true,
                                   submit_for_review: true, automatic_release: false, force: true,
                                   run_precheck_before_submit: true, precheck_include_in_app_purchases: false)
      result = status
      AegisRelease.require!(%w[WAITING_FOR_REVIEW IN_REVIEW].include?(result['appVersionState']) ||
                            %w[WAITING_FOR_REVIEW IN_REVIEW].include?(result['appStoreState']),
                            'App Review submission has not been confirmed; inspect ASC')
      AegisRelease.require!(result['releaseType'] == 'MANUAL', 'App Store manual release policy was not confirmed')
      result.merge('status' => 'app_review_submitted')
    end
  end

end
