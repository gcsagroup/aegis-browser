# frozen_string_literal: true
require 'minitest/autorun'
require 'tmpdir'
require_relative '../lib/release'
require_relative '../../scripts/release/ios-private-alpha'

class ReleaseFixture < Minitest::Test
  def setup
    @root = File.realpath(Dir.mktmpdir('aegis-release-test-'))
    write('.gitignore', ".artifacts/\n")
    write('apps/ios/project.yml', "MARKETING_VERSION: 3.2\nCURRENT_PROJECT_VERSION: 69\n")
    write('scripts/release/ios-durable.py', <<~PY)
      import pathlib, sys
      if pathlib.Path('.artifacts/fail-durable').exists():
          sys.exit(2)
    PY
    git('init', '-q')
    # 测试结束后立即删除临时仓库，避免后台维护同时移除锁文件。
    git('config', '--local', 'maintenance.auto', 'false')
    git('config', 'user.name', 'Fixture')
    git('config', 'user.email', 'fixture@example.invalid')
    git('add', '.')
    git('commit', '-qm', 'fixture')
  end

  def teardown
    FileUtils.remove_entry(@root)
  end

  def write(relative, value)
    path = File.join(@root, relative)
    FileUtils.mkdir_p(File.dirname(path))
    File.write(path, value)
    path
  end

  def git(*args)
    AegisRelease.command('git', *args, cwd: @root)
  end

  def request(platform = 'ios', **options)
    AegisRelease::Request.new(platform, {profile: 'release'}.merge(options), root: @root)
  end

  def package(platform = 'ios', draft_resource: nil, **options)
    req = request(platform, **options)
    FileUtils.mkdir_p(req.directory)
    extension = req.format
    path = File.join(req.directory, "Aegis.#{extension}")
    if req.destination == 'github-draft'
      AegisRelease.command('python3', '-c',
                           'from zipfile import ZipFile; import sys; ZipFile(sys.argv[1], "w").writestr(sys.argv[2], "fixture")',
                           path, draft_resource || 'Payload/Aegis.app/Info.plist')
    else
      File.write(path, 'fixture, not a real package')
    end
    sha = AegisRelease::Receipt.create(req, [path], AegisRelease.source(@root), 'signing' => 'fixture', 'appleTeamId' => 'ABCDEFGHIJ', 'certificateSha1' => 'A' * 40,
                                      'provisioningProfiles' => AegisRelease::IOS_TARGETS.values.to_h { |id| [id, 'fixture'] })
    [req, sha, path]
  end

end

class ReleaseTest < ReleaseFixture
  def test_receipt_records_four_part_product_version_for_new_packages
    req, = package(version: '1.1.0', build: '48')
    assert_equal '1.1.0.48', JSON.parse(File.read(req.manifest_path)).fetch('productVersion')
  end

  def test_new_package_requires_the_project_identity
    assert_nil request.validate_stage!('package')
    [{version: '3.3'}, {build: '70'}].each do |options|
      mismatch = request(destination: 'testflight', **options)
      error = assert_raises(AegisRelease::Error) { mismatch.validate_stage!('package') }
      assert_includes error.message, '3.2 (69) from apps/ios/project.yml'
      assert_raises(AegisRelease::Error) { AegisRelease::Pipeline.new(mismatch, Object.new).package }
      mismatch.validate_stage!('status')
    end
  end

  def test_native_identity_accepts_quoted_and_unquoted_scalars_in_supported_schemas
    ['1.0', '1.10', '1.0.1', '"1.0"', "'1.0'"].each do |version|
      ['127', '"127"', "'127'"].each do |build|
        ["MARKETING_VERSION: #{version}\nCURRENT_PROJECT_VERSION: #{build}\n",
         "settings:\n  base:\n    MARKETING_VERSION: #{version} # default\n    CURRENT_PROJECT_VERSION: #{build}\n"].each do |yaml|
          write('apps/ios/project.yml', yaml)
          req = request
          assert_equal version.delete("\"'"), req.version
          assert_equal '127', req.build
        end
      end
    end
  end

  def test_actual_xcodegen_default_and_explicit_delivery_identity
    source = File.read(File.join(AegisRelease::ROOT, 'apps/ios/project.yml'))
    defaults = Psych.safe_load(source).fetch('settings').fetch('base')
    write('apps/ios/project.yml', source)
    native = request
    assert_equal defaults.fetch('MARKETING_VERSION').to_s, native.version
    assert_equal defaults.fetch('CURRENT_PROJECT_VERSION').to_s, native.build
    delivery = request(version: '1.0.1', build: '16')
    assert_equal '1.0.1', delivery.version
    assert_equal '16', delivery.build
    assert_equal 'release', delivery.profile
    ['1.0suffix', '1', '1.0.1.2', '1.0;echo'].each do |invalid|
      assert_raises(AegisRelease::Error) { request(version: invalid, build: '16') }
    end
    assert_raises(AegisRelease::Error) { request(version: '1.0.1', build: '0') }
  end

  def test_native_identity_rejects_malformed_or_ambiguous_yaml
    invalid = [
      'MARKETING_VERSION: "1.0',
      "MARKETING_VERSION: 1.0suffix\nCURRENT_PROJECT_VERSION: 16",
      "MARKETING_VERSION: 1.0\nCURRENT_PROJECT_VERSION: 16suffix",
      "MARKETING_VERSION: [1, 0]\nCURRENT_PROJECT_VERSION: 16",
      "MARKETING_VERSION: !!bool true\nCURRENT_PROJECT_VERSION: 16",
      "MARKETING_VERSION: &version 1.0\nCURRENT_PROJECT_VERSION: *version",
      "MARKETING_VERSION: 1.0\nMARKETING_VERSION: 2.0\nCURRENT_PROJECT_VERSION: 16",
      "settings:\n  base: []",
      "settings:\n  base:\n    MARKETING_VERSION: 1.0\n    CURRENT_PROJECT_VERSION: 16\n  base: {}",
      "MARKETING_VERSION: 1.0\nCURRENT_PROJECT_VERSION: 16\nsettings: {base: {}}",
      "MARKETING_VERSION: 1.0\nCURRENT_PROJECT_VERSION: 16\n---\nMARKETING_VERSION: 2.0",
      "settings:\n  base:\n    MARKETING_VERSION: 1.0\n    CURRENT_PROJECT_VERSION: 0"
    ]
    invalid.each do |yaml|
      write('apps/ios/project.yml', yaml)
      assert_raises(AegisRelease::Error, yaml) { request }
    end
  end

  def test_private_beta_inputs_are_opt_in_manual_only_and_scrubbed_before_build
    keys = %w[AEGIS_IOS_BETA_TEST_NODE_ENABLED AEGIS_IOS_TEST_NODE_BASE64 AEGIS_IOS_TEST_SUBSCRIPTION_BASE64
              AEGIS_IOS_BETA_CATALOGUE_BASE64 AEGIS_IOS_EXTERNAL_BETA]
    previous = keys.to_h { |key| [key, ENV[key]] }
    [%w[release manual], %w[alpha manual], %w[beta cloud]].each do |profile, mode|
      keys.each { |key| ENV[key] = key.end_with?('ENABLED') ? 'true' : 'private-fixture' }
      flow = AegisRelease::Pipeline.new(request(profile: profile, signing_mode: mode), Object.new)
      flow.define_singleton_method(:package_ios_impl) { |_| raise 'must not build' }
      assert_raises(AegisRelease::Error) { flow.package_ios }
      keys.each { |key| refute ENV.key?(key) }
    end
    keys.drop(1).each { |key| ENV.delete(key) }
    ENV['AEGIS_IOS_BETA_TEST_NODE_ENABLED'] = 'true'
    flow = AegisRelease::Pipeline.new(request(profile: 'beta', signing_mode: 'manual', destination: 'testflight'), Object.new)
    error = assert_raises(AegisRelease::Error) { flow.package_ios }
    assert_match(/uses Alpha/, error.message)
    [false, true].each do |fail_verification|
      ENV['AEGIS_IOS_BETA_TEST_NODE_ENABLED'] = 'true'
      ENV['AEGIS_IOS_EXTERNAL_BETA'] = 'true'
      req = request(profile: 'beta', destination: 'testflight', signing_mode: 'manual', run_id: "sealed-#{fail_verification}")
      flow = AegisRelease::Pipeline.new(req, Object.new)
      checks = self
      calls = []
      private_path = nil
      flow.define_singleton_method(:run) do |*args, env: {}|
        calls << args[2]
        private_path = args[args.index('--directory') + 1]
        checks.assert(File.directory?(private_path))
        checks.assert_empty(env)
        raise AegisRelease::Error, 'verification failed' if fail_verification && args[2] == 'verify-external'
      end
      flow.define_singleton_method(:package_ios_impl) do |_|
        keys.each { |key| checks.refute ENV.key?(key) }
        checks.assert_equal ["AEGIS_EXTERNAL_BETA_NODES_FILE=#{private_path}/nodes.sealed"], Shellwords.split(@private_beta_xcargs)
        [['fixture.ipa'], {}]
      end
      if fail_verification
        assert_raises(AegisRelease::Error) { flow.package_ios }
      else
        _paths, details = flow.package_ios
        assert_equal true, details.fetch('privateBetaTestNode')
        assert_equal true, details.fetch('externalBetaNodes')
      end
      assert_equal %w[stage-external verify-external], calls
      refute File.exist?(private_path)
      assert_nil flow.instance_variable_get(:@private_beta_xcargs)
    end
  ensure
    previous&.each { |key, value| value ? ENV[key] = value : ENV.delete(key) }
  end

  def test_recoverable_external_beta_stages_approved_inputs_outside_the_export
    pending = File.join(@root, '.artifacts', 'pending')
    export_dir = File.join(pending, 'export')
    ciphertext = 'sealed fixture'
    settings = { 'RELEASE_STAGE' => 'package', 'RELEASE_RECOVERABLE' => 'true',
                 'AEGIS_IOS_MANUAL_ARCHIVE_DIR' => export_dir, 'AEGIS_IOS_BETA_TEST_NODE_ENABLED' => 'true',
                 'AEGIS_IOS_EXTERNAL_BETA' => 'true', 'AEGIS_IOS_MANUAL_INPUT_SHA256' => Digest::SHA256.hexdigest(ciphertext) }
    previous = settings.keys.to_h { |key| [key, ENV[key]] }
    ENV.update(settings)
    pipeline = AegisRelease::Pipeline.new(request(profile: 'beta', destination: 'testflight', signing_mode: 'manual'), Object.new)
    staged = []
    pipeline.define_singleton_method(:run) do |*args|
      directory = args.fetch(args.index('--directory') + 1)
      staged << [args.fetch(2), directory]
      File.write(File.join(directory, 'nodes.sealed'), ciphertext)
    end
    pipeline.define_singleton_method(:package_ios_impl) { |_| raise AegisRelease::Error, 'archive interrupted' }
    assert_match(/archive interrupted/, assert_raises(AegisRelease::Error) { pipeline.package_ios }.message)
    assert_equal ['stage-external'], staged.map(&:first)
    assert_equal pending, File.dirname(staged.first.last)
    assert_empty Dir.children(export_dir)
  ensure
    previous&.each { |key, value| value ? ENV[key] = value : ENV.delete(key) }
  end

  def test_both_upload_verifiers_use_the_receipted_private_beta_audience
    [true, false].each do |private_beta|
      req = request(profile: 'beta', destination: 'testflight', run_id: "verify-#{private_beta}")
      FileUtils.mkdir_p(req.directory)
      ipa = File.join(req.directory, 'fixture.ipa')
      File.write(ipa, 'local verifier fixture')
      details = { 'privateBetaTestNode' => private_beta, 'signingMode' => 'manual',
                  'appleTeamId' => 'ABCDEFGHIJ', 'certificateSha1' => 'A' * 40, 'provisioningProfiles' => {} }
      digest = AegisRelease::Receipt.create(req, [ipa], AegisRelease.source(@root), details)
      flow = AegisRelease::Pipeline.new(req, Object.new)
      calls = {}
      flow.define_singleton_method(:preflight_upload) {}
      flow.define_singleton_method(:run) { |*args| calls[File.basename(args[1])] = args }
      flow.define_singleton_method(:store) { throw :verified }
      catch(:verified) { flow.upload(digest) }
      %w[verify-ipa.py verify-signed-ios.py].each do |verifier|
        assert_equal private_beta, calls.fetch(verifier).include?('--private-beta')
      end
    end
  end

  def test_signing_mode_defaults_to_cloud_and_manual_requires_explicit_selection
    assert_equal 'cloud', request.signing_mode
    assert_equal 'manual', request(signing_mode: 'manual').plan.fetch('signingMode')
    assert_raises(AegisRelease::Error) { request(signing_mode: 'automatic') }
    previous = ENV['GITHUB_ACTIONS']
    ENV.delete('GITHUB_ACTIONS')
    flow = AegisRelease::Pipeline.new(request, Object.new)
    assert_raises(AegisRelease::Error) { flow.package_ios }
  ensure
    previous ? ENV['GITHUB_ACTIONS'] = previous : ENV.delete('GITHUB_ACTIONS')
  end

  def test_cloud_failure_never_retries_manual_signing_implicitly
    attempts = []
    flow = AegisRelease::Pipeline.new(request, Object.new)
    flow.define_singleton_method(:package_ios_cloud) do |_archive_args = nil|
      attempts << :cloud
      raise AegisRelease::Error, 'cloud signing unavailable'
    end
    flow.define_singleton_method(:required) { |_key| attempts << :manual; raise 'manual fallback was implicit' }
    error = assert_raises(AegisRelease::Error) { flow.package_ios }
    assert_equal 'cloud signing unavailable', error.message
    assert_equal [:cloud], attempts
  end

  def test_cloud_archive_requires_a_separately_supplied_producer_digest
    keys = %w[AEGIS_CLOUD_ARCHIVE_INPUT AEGIS_CLOUD_ARCHIVE_MANIFEST_SHA256]
    previous = keys.to_h { |key| [key, ENV[key]] }
    flow = AegisRelease::Pipeline.new(request, Object.new)
    archive = write('.artifacts/development-transfer/archive.zip', 'archive fixture')
    manifest = write('.artifacts/development-transfer/archive-manifest.json', JSON.generate('archive_sha256' => AegisRelease.digest(archive)))
    directory = File.dirname(manifest)
    original_digest = AegisRelease.digest(manifest)
    [['', ''], [directory, original_digest], [directory, ''], ['', original_digest],
     [directory, 'invalid'], [directory, '0' * 64]].each do |path, digest|
      ENV[keys[0]], ENV[keys[1]] = path, digest
      if path.empty? && digest.empty?
        assert_empty flow.cloud_archive_arguments
      elsif !path.empty? && digest == original_digest
        assert_equal ['--archive-input', path, '--archive-manifest-sha256', digest], flow.cloud_archive_arguments
      else
        assert_raises(AegisRelease::Error) { flow.cloud_archive_arguments }
      end
    end
  ensure
    previous&.each { |key, value| value ? ENV[key] = value : ENV.delete(key) }
  end

  def test_changed_manifest_is_rejected_before_permanent_export_allocation
    original_host = RbConfig::CONFIG['host_os']
    RbConfig::CONFIG['host_os'] = 'darwin'
    keys = %w[AEGIS_CLOUD_ARCHIVE_INPUT AEGIS_CLOUD_ARCHIVE_MANIFEST_SHA256 AEGIS_APPLE_TEAM_ID GITHUB_ACTIONS]
    previous = keys.to_h { |key| [key, ENV[key]] }
    manifest = write('.artifacts/development-transfer/archive-manifest.json', '{"fixture":"original"}')
    ENV[keys[0]] = File.dirname(manifest)
    ENV[keys[1]] = AegisRelease.digest(manifest)
    ENV[keys[2]] = 'ABCDEFGHIJ'
    ENV[keys[3]] = 'true'
    File.write(manifest, '{"fixture":"changed"}')
    flow = AegisRelease::Pipeline.new(request, Object.new)
    flow.define_singleton_method(:admit_source!) { true }
    commands = []
    flow.define_singleton_method(:run) { |*arguments, **_options| commands << arguments; true }
    error = assert_raises(AegisRelease::Error) { flow.package }
    assert_match(/producer before export allocation/, error.message)
    assert_empty commands
  ensure
    RbConfig::CONFIG['host_os'] = original_host if original_host
    previous&.each { |key, value| value ? ENV[key] = value : ENV.delete(key) }
  end

  def test_changed_or_missing_archive_zip_is_rejected_before_any_export_command
    original_host = RbConfig::CONFIG['host_os']
    RbConfig::CONFIG['host_os'] = 'darwin'
    keys = %w[AEGIS_CLOUD_ARCHIVE_INPUT AEGIS_CLOUD_ARCHIVE_MANIFEST_SHA256 AEGIS_APPLE_TEAM_ID GITHUB_ACTIONS]
    previous = keys.to_h { |key| [key, ENV[key]] }
    archive = write('.artifacts/development-transfer/archive.zip', 'original archive')
    manifest = write('.artifacts/development-transfer/archive-manifest.json', JSON.generate('archive_sha256' => AegisRelease.digest(archive)))
    ENV[keys[0]], ENV[keys[1]], ENV[keys[2]], ENV[keys[3]] = File.dirname(manifest), AegisRelease.digest(manifest), 'ABCDEFGHIJ', 'true'
    flow = AegisRelease::Pipeline.new(request, Object.new)
    flow.define_singleton_method(:admit_source!) { true }
    commands = []
    flow.define_singleton_method(:run) { |*arguments, **_options| commands << arguments; true }
    File.write(archive, 'corrupt bytes')
    error = assert_raises(AegisRelease::Error) { flow.package }
    assert_match(/ZIP differs.*before export allocation/, error.message)
    File.unlink(archive)
    assert_raises(AegisRelease::Error) { flow.package }
    assert_empty commands
  ensure
    RbConfig::CONFIG['host_os'] = original_host if original_host
    previous&.each { |key, value| value ? ENV[key] = value : ENV.delete(key) }
  end

  def test_relative_archive_input_is_bound_to_request_root_from_a_fastlane_working_directory
    keys = %w[AEGIS_CLOUD_ARCHIVE_INPUT AEGIS_CLOUD_ARCHIVE_MANIFEST_SHA256]
    previous = keys.to_h { |key| [key, ENV[key]] }
    archive = write('.artifacts/fixture-transfer/archive.zip', 'original archive')
    manifest = write('.artifacts/fixture-transfer/archive-manifest.json', JSON.generate('archive_sha256' => AegisRelease.digest(archive)))
    FileUtils.mkdir_p(File.join(@root, 'fastlane'))
    ENV[keys[0]], ENV[keys[1]] = '.artifacts/fixture-transfer', AegisRelease.digest(manifest)
    flow = AegisRelease::Pipeline.new(request, Object.new)
    Dir.chdir(File.join(@root, 'fastlane')) do
      assert_equal ['--archive-input', File.dirname(manifest), '--archive-manifest-sha256', ENV[keys[1]]], flow.cloud_archive_arguments
    end
  ensure
    previous&.each { |key, value| value ? ENV[key] = value : ENV.delete(key) }
  end

  def test_package_passes_the_preallocation_transfer_arguments_without_reading_them_twice
    original_host = RbConfig::CONFIG['host_os']
    RbConfig::CONFIG['host_os'] = 'darwin'
    previous = ENV['AEGIS_APPLE_TEAM_ID']
    ENV['AEGIS_APPLE_TEAM_ID'] = 'ABCDEFGHIJ'
    flow = AegisRelease::Pipeline.new(request, Object.new)
    flow.define_singleton_method(:admit_source!) { true }
    verified = ['--archive-input', '/verified/original', '--archive-manifest-sha256', 'a' * 64]
    calls = 0
    flow.define_singleton_method(:cloud_archive_arguments) { calls += 1; verified }
    flow.define_singleton_method(:run) { |*_arguments, **_options| true }
    flow.define_singleton_method(:package_ios_cloud) { |arguments| throw(:at_builder, arguments) }
    assert_same verified, catch(:at_builder) { flow.package }
    assert_equal 1, calls
  ensure
    RbConfig::CONFIG['host_os'] = original_host if original_host
    previous ? ENV['AEGIS_APPLE_TEAM_ID'] = previous : ENV.delete('AEGIS_APPLE_TEAM_ID')
  end

  def test_store_readonly_stages_authorize_before_asc_authentication
    [->(flow) { flow.store }, ->(flow) { flow.status }, ->(flow) { flow.wait }].each do |operation|
      flow = AegisRelease::Pipeline.new(request(destination: 'testflight'), Object.new)
      flow.define_singleton_method(:authorize_operator!) { raise AegisRelease::Error, 'Admin required' }
      error = assert_raises(AegisRelease::Error) { operation.call(flow) }
      assert_equal 'Admin required', error.message
    end
  end

  def test_process_helpers_never_interpret_a_single_command_as_shell
    marker = File.join(@root, 'shell-was-used')
    command = "printf injected > #{marker}"
    assert_raises(Errno::ENOENT) { AegisRelease.command(command, cwd: @root) }
    refute File.exist?(marker)
    flow = AegisRelease::Pipeline.new(request, Object.new)
    assert_raises(Errno::ENOENT) { flow.run(command) }
    refute File.exist?(marker)
  end

  def test_binary_command_preserves_exact_download_bytes
    assert_equal " \x00\n".b, AegisRelease.command(RbConfig.ruby, '-e', 'STDOUT.binmode; STDOUT.write(" \\x00\\n")', cwd: @root, binary: true)
  end

  def test_plan_is_read_only_and_reports_dirty_source
    write('uncommitted.txt', 'pending')
    value = request.plan
    assert value['source']['dirty']
    assert_equal 'com.gcsa.aegis', value['applicationId']
    assert_equal '3.2', value['version']
    refute File.exist?(File.join(@root, '.artifacts'))
    assert_raises(AegisRelease::Error) { AegisRelease.source(@root) }
  end

  def test_destination_matrix
    assert_equal 'testflight', request(destination: 'testflight').destination
    %w[android macos].each { |platform| assert_raises(AegisRelease::Error) { request(platform) } }
    assert_equal 'github-draft', request(destination: 'github-draft', tag: 'candidate/ios/3.2-release.69').destination
  end

  def test_candidate_namespace_and_input_injection_are_rejected
    ['v2.2.0.144', 'candidate/ios/../main', 'candidate/android/x', 'candidate/ios/x;touch x'].each do |tag|
      assert_raises(AegisRelease::Error) { request(destination: 'github-draft', tag: tag) }
    end
    ['../escape', '/tmp/out', 'a/../b', 'x$(touch bad)', 'x\ny'].each do |run_id|
      assert_raises(AegisRelease::Error) { request(run_id: run_id) }
    end
    assert_raises(AegisRelease::Error) { request(version: '3.2;echo') }
    assert_raises(AegisRelease::Error) { request(build: '0') }
    assert_raises(AegisRelease::Error) { request(force: 'true') }
  end

  def test_receipt_verifies_real_bytes_and_same_source
    req, sha, artifact = package
    receipt = AegisRelease::Receipt.verify(req, sha)
    assert_equal false, receipt['releaseReady']
    File.write(artifact, 'corrupt')
    assert_raises(AegisRelease::Error) { AegisRelease::Receipt.verify(req, sha) }
  end

  def test_receipt_rejects_missing_digest_and_edited_metadata
    req, sha = package
    assert_raises(AegisRelease::Error) { AegisRelease::Receipt.verify(req, nil) }
    File.write(req.manifest_path, File.read(req.manifest_path).sub('3.2', '3.3'))
    assert_raises(AegisRelease::Error) { AegisRelease::Receipt.verify(req, sha) }
  end

  def test_checksum_sidecar_cannot_disagree_with_the_manifest
    req, sha = package
    File.write(req.manifest_path + '.sha256', 'wrong checksum')
    assert_raises(AegisRelease::Error) { AegisRelease::Receipt.verify(req, sha) }
  end

  def test_new_commit_invalidates_previous_artifact
    req, sha = package
    write('new.txt', 'next source')
    git('add', 'new.txt')
    git('commit', '-qm', 'next')
    assert_raises(AegisRelease::Error) { AegisRelease::Receipt.verify(req, sha) }
  end

  def test_symlinked_artifact_is_not_accepted_even_with_matching_bytes
    req, sha, artifact = package
    external = write('external.bin', File.read(artifact))
    git('add', 'external.bin')
    git('commit', '-qm', 'external')
    File.unlink(artifact)
    File.symlink(external, artifact)
    assert_raises(AegisRelease::Error) { AegisRelease.digest(artifact) }
    assert_raises(AegisRelease::Error) { AegisRelease::Receipt.verify(req, sha) }
  end

  def test_symlinked_output_ancestor_is_refused
    File.symlink(Dir.tmpdir, File.join(@root, '.artifacts'))
    assert_raises(AegisRelease::Error) { AegisRelease.real_path!(request.directory) }
  end

  def test_manifest_rejects_path_traversal_and_duplicate_assets
    req, = package
    original = JSON.parse(File.read(req.manifest_path))
    [original.merge('assets' => [original['assets'][0].merge('name' => '../outside.ipa')]),
     original.merge('assets' => original['assets'] * 2)].each do |value|
      File.write(req.manifest_path, JSON.generate(value))
      sha = AegisRelease.digest(req.manifest_path)
      File.write(req.manifest_path + '.sha256', "#{sha}  #{File.basename(req.manifest_path)}\n")
      assert_raises(AegisRelease::Error) { AegisRelease::Receipt.verify(req, sha) }
    end
  end

  def test_missing_installable_asset_is_not_a_package
    req, = package
    value = JSON.parse(File.read(req.manifest_path))
    value['assets'] = []
    File.write(req.manifest_path, JSON.generate(value))
    sha = AegisRelease.digest(req.manifest_path)
    File.write(req.manifest_path + '.sha256', "#{sha}  #{File.basename(req.manifest_path)}\n")
    assert_raises(AegisRelease::Error) { AegisRelease::Receipt.verify(req, sha) }
  end

  def test_package_error_cannot_emit_a_success_receipt
    req = request
    flow = AegisRelease::Pipeline.new(req, Object.new)
    assert_raises(AegisRelease::Error) { flow.package }
    refute File.exist?(req.manifest_path)
  end

  module DraftStub
    attr_reader :mutations
    attr_accessor :remote, :tag_sha, :assets, :corrupt_upload, :on_read, :hide_from_list, :fail_after_create
    def configure_fixture
      @tag_sha = @receipt['source']['sha']
      @mutations, @assets = [], []
      self
    end
    def api(path)
      on_read&.call
      return { 'sha' => tag_sha } if path.start_with?('commits/')
      return remote if /\Areleases\/\d+\z/.match?(path)
      assets
    end
    def fetch_asset_bytes(asset)
      File.binread(File.join(@request.directory, asset.fetch('name')))
    end
    def releases
      on_read&.call
      remote && !hide_from_list ? [remote] : []
    end
    def gh(*args)
      @mutations << args
      if args[1] == 'create' || (args[0] == 'api' && args.include?('POST'))
        @remote = { 'id' => 1, 'tag_name' => @request.tag, 'draft' => true, 'prerelease' => true,
                    'target_commitish' => tag_sha, 'html_url' => 'https://github.com/gcsagroup/aegis-browser/releases/untagged/fixture' }
        raise IOError, 'creation response lost' if fail_after_create
        return JSON.generate(@remote)
      elsif args[1] == 'upload'
        path = args[3]
        @assets << { 'name' => File.basename(path), 'size' => File.size(path), 'state' => 'uploaded',
                     'digest' => corrupt_upload ? 'sha256:wrong' : "sha256:#{AegisRelease.digest(path)}" }
      end
      ''
    end
  end

  def draft(draft_resource: nil)
    req, sha = package('ios', draft_resource: draft_resource, destination: 'github-draft', tag: 'candidate/ios/3.2-release.69')
    receipt = AegisRelease::Receipt.verify(req, sha)
    AegisRelease::Draft.new(req, receipt, sha, environment: {}).extend(DraftStub).configure_fixture
  end

  def test_draft_rejects_private_alpha_resource_without_manifest_marker
    publisher = draft(draft_resource: 'Payload/Aegis.app/AegisAlphaTestNodes.json')
    publisher.on_read = -> { flunk 'Private package must be rejected before GitHub access' }
    error = assert_raises(AegisRelease::Error) { publisher.upload }
    assert_includes error.message, 'Private iOS test resources cannot be published'
    assert_empty publisher.mutations
  end

  def test_draft_downloaded_bytes_must_match_even_when_server_digest_matches
    publisher = draft
    publisher.define_singleton_method(:fetch_asset_bytes) { |_asset| 'substituted bytes' }
    assert_raises(AegisRelease::Error) { publisher.upload }
  end

  def test_admission_is_checked_at_each_draft_mutation
    publisher = draft
    publisher.instance_variable_set(:@admission, -> { raise AegisRelease::Error, 'Main advanced' })
    assert_raises(AegisRelease::Error) { publisher.upload }
    assert_empty publisher.mutations
  end

  def test_draft_creation_upload_readback_and_idempotent_retry
    publisher = draft
    assert_equal 'draft_assets_verified', publisher.upload['status']
    assert_equal 4, publisher.mutations.size # create + IPA + manifest + checksum
    creation = publisher.mutations.first
    assert_equal 'api', creation.first
    payload = JSON.parse(File.read(creation[creation.index('--input') + 1]))
    assert_equal true, payload['draft']
    assert_equal true, payload['prerelease']
    assert_equal publisher.tag_sha, payload['target_commitish']
    refute publisher.mutations.flatten.include?('--clobber')
    count = publisher.mutations.size
    publisher.hide_from_list = true
    publisher.upload
    assert_equal count, publisher.mutations.size
  end

  def test_creation_response_identifies_a_draft_not_yet_visible_in_the_inventory
    publisher = draft
    publisher.hide_from_list = true
    assert_equal 'draft_assets_verified', publisher.upload['status']
    assert_equal 4, publisher.mutations.size
  end

  def test_lost_creation_response_cannot_create_a_second_draft
    publisher = draft
    publisher.hide_from_list = true
    publisher.fail_after_create = true
    assert_raises(IOError) { publisher.upload }
    assert_raises(AegisRelease::Error) { publisher.upload }
    assert_equal 1, publisher.mutations.size
    assert_empty publisher.assets
  end

  def test_actions_rerun_cannot_create_a_draft_without_a_known_remote_or_receipt
    publisher = draft
    publisher.instance_variable_set(:@environment, { 'GITHUB_ACTIONS' => 'true', 'GITHUB_RUN_ATTEMPT' => '2' })
    assert_raises(AegisRelease::Error) { publisher.upload }
    assert_empty publisher.mutations
  end

  def test_tag_changed_during_inventory_read_cannot_create_a_release
    publisher = draft
    reads = 0
    publisher.on_read = -> { reads += 1; publisher.tag_sha = '0' * 40 if reads >= 2 }
    assert_raises(AegisRelease::Error) { publisher.upload }
    assert_empty publisher.mutations
  end

  def test_wrong_tag_prevents_all_remote_writes
    publisher = draft
    publisher.tag_sha = '0' * 40
    assert_raises(AegisRelease::Error) { publisher.upload }
    assert_empty publisher.mutations
  end

  def test_published_release_cannot_be_reused_or_changed
    publisher = draft
    publisher.upload
    publisher.remote['draft'] = false
    count = publisher.mutations.size
    assert_raises(AegisRelease::Error) { publisher.upload }
    assert_equal count, publisher.mutations.size
  end

  def test_corrupt_remote_digest_does_not_claim_upload_success
    publisher = draft
    publisher.corrupt_upload = true
    assert_raises(AegisRelease::Error) { publisher.upload }
    assert publisher.remote['draft']
  end

  def test_manifest_change_during_network_reads_is_rejected
    publisher = draft
    req = publisher.instance_variable_get(:@request)
    publisher.on_read = -> { File.write(req.manifest_path, '{}') }
    assert_raises(AegisRelease::Error) { publisher.upload }
    refute publisher.mutations.any? { |args| args[1] == 'upload' }
  end

  def test_draft_notes_cannot_follow_a_symlink
    publisher = draft
    req = publisher.instance_variable_get(:@request)
    target = File.join(req.directory, 'preserve.txt')
    File.write(target, 'preserve')
    File.symlink(target, File.join(req.directory, 'draft-notes.txt'))
    assert_raises(AegisRelease::Error) { publisher.upload }
    assert_equal 'preserve', File.read(target)
    assert_empty publisher.mutations
  end

  def test_manual_package_admission_runs_before_signing_inputs
    original_host = RbConfig::CONFIG['host_os']
    RbConfig::CONFIG['host_os'] = 'darwin'
    req = request(signing_mode: 'manual')
    flow = AegisRelease::Pipeline.new(req, Object.new)
    flow.define_singleton_method(:admit_source!) { raise AegisRelease::Error, 'Source admission denied' }
    error = assert_raises(AegisRelease::Error) { flow.package }
    assert_equal 'Source admission denied', error.message
    refute File.exist?(req.directory)
  ensure
    RbConfig::CONFIG['host_os'] = original_host
  end

  def test_recoverable_standard_and_private_alpha_recheck_archive_after_staging
    previous = ENV.to_h
    original_host = RbConfig::CONFIG['host_os']
    RbConfig::CONFIG['host_os'] = 'darwin'
    ENV.update(
      'GITHUB_ACTIONS' => 'true', 'GITHUB_SHA' => git('rev-parse', 'HEAD').strip,
      'RELEASE_RECOVERABLE' => 'true', 'RELEASE_STAGE' => 'package',
      'RELEASE_VERSION' => '3.2', 'RELEASE_BUILD' => '69', 'RELEASE_RUN_ID' => 'ios-gh-1-1',
      'AEGIS_APPLE_TEAM_ID' => 'ABCDEFGHIJ', 'AEGIS_IOS_CERT_SHA1' => 'A' * 40,
      'AEGIS_LINK_PRODUCTION_PORTAL' => 'https://link.example.com',
      'AEGIS_IOS_PROFILES' => AegisRelease::IOS_TARGETS.values.to_h { |id| [id, 'fixture'] }.to_json,
      'AEGIS_IOS_BETA_TEST_NODE_ENABLED' => nil, 'AEGIS_IOS_EXTERNAL_BETA' => nil
    )
    [:standard, :private_alpha].product([false, true]).each do |route, deny_late|
      private_root = File.join(@root, '.artifacts', "#{route}-#{deny_late}")
      ENV['AEGIS_IOS_MANUAL_ARCHIVE_DIR'] = File.join(private_root, 'export')
      FileUtils.mkdir_p(private_root)
      events = []
      builder = Object.new
      checks = self
      builder.define_singleton_method(:update_code_signing_settings) { |**_options| events << :signing }
      builder.define_singleton_method(:build_app) do |**options|
        checks.assert_includes Shellwords.split(options.fetch(:xcargs)), 'AEGIS_LINK_PRODUCTION_PORTAL=https://link.example.com'
        events << :build
        raise AegisRelease::Error, 'fixture Fastlane boundary'
      end
      root = @root
      if route == :standard
        flow = AegisRelease::Pipeline.new(request(signing_mode: 'manual', destination: 'testflight'), builder)
        archive = -> { flow.package }
      else
        flow = AegisPrivateAlpha::Pipeline.new(private_root, builder)
        flow.request.define_singleton_method(:root) { root }
        archive = -> { flow.package_private }
      end
      flow.define_singleton_method(:admit_source!) { events << :source }
      flow.define_singleton_method(:run) do |*args, **_options|
        events << :portal if args[2].to_s.end_with?('/ios_link_portal.py')
        case args[2]
        when 'check-manual-archive'
          events << :guard
          raise AegisRelease::Error, 'late archive guard rejected the run' if deny_late && events.include?(:core)
        when 'stage'
          events << :firebase
        else
          events << :core if File.basename(args[1]) == 'prepare-ios-package-core.sh'
        end
      end
      error = assert_raises(AegisRelease::Error, &archive)
      assert_equal(deny_late ? 'late archive guard rejected the run' : 'fixture Fastlane boundary', error.message)
      expected = [:source, :portal, :guard, :firebase, :core] + [:signing] * 4 + [:source, :guard]
      expected << :build unless deny_late
      assert_equal expected, events
    end
  ensure
    ENV.replace(previous)
    RbConfig::CONFIG['host_os'] = original_host
  end

  class FakeApple
    attr_reader :uploads
    attr_accessor :fail_upload
    def initialize
      @uploads = []
    end
    def app_store_connect_api_key(**_options)
      { token: 'fixture-token' }
    end
    def upload_to_testflight(**options)
      @uploads << options
      raise AegisRelease::Error, 'simulated upload connection loss' if fail_upload
    end
  end

  module PipelineStub
    def admit_source!
      true # Unit builder boundary; public package admission has a separate negative test.
    end
    def run(*args, **_options)
      if args[2] == 'stage-internal'
        File.write(File.join(args.fetch(args.index('--directory') + 1), 'quota-state'), 'unavailable')
      end
      true # The separately executed Python suite tests actual IPA parsing.
    end
  end

  def fixture_pipeline(req, fastlane)
    AegisRelease::Pipeline.new(req, fastlane).extend(PipelineStub)
  end

  def test_ios_export_limits_only_alpha_to_internal_testing
    routes = [%w[alpha artifacts], %w[alpha github-draft], %w[beta artifacts], %w[release artifacts],
              ['beta', 'testflight', true]]
    routes.each do |profile, destination, private_beta|
      options = { profile: profile, destination: destination, signing_mode: 'manual' }
      options[:tag] = "candidate/ios/3.2-#{profile}.69" if destination == 'github-draft'
      req = request(**options)
      builder = Object.new
      builder.define_singleton_method(:update_code_signing_settings) { |**_options| }
      checks = self
      internal_only = profile == 'alpha'
      builder.define_singleton_method(:build_app) do |**build_options|
        checks.assert_equal(internal_only, build_options.fetch(:export_options).fetch(:testFlightInternalTestingOnly))
        checks.assert_includes(build_options.fetch(:xcargs).split, "AEGIS_FIREBASE_CHANNEL=#{profile}")
        checks.assert_includes(build_options.fetch(:xcargs).split, "AEGIS_ACCESS_RELEASE_CHANNEL=#{profile}")
        File.write(File.join(build_options.fetch(:output_directory), build_options.fetch(:output_name)), 'fixture IPA')
      end
      keys = %w[AEGIS_APPLE_TEAM_ID AEGIS_IOS_PROFILES AEGIS_IOS_CERT_SHA1 AEGIS_IOS_BETA_TEST_NODE_ENABLED AEGIS_LINK_PRODUCTION_PORTAL
                AEGIS_IOS_TEST_NODE_BASE64 AEGIS_IOS_TEST_SUBSCRIPTION_BASE64 AEGIS_IOS_EXTERNAL_BETA]
      previous = keys.to_h { |key| [key, ENV[key]] }
      ENV['AEGIS_APPLE_TEAM_ID'] = 'ABCDEFGHIJ'
      ENV['AEGIS_LINK_PRODUCTION_PORTAL'] = 'https://link.example.com'
      ENV['AEGIS_IOS_CERT_SHA1'] = 'A' * 40
      ENV['AEGIS_IOS_PROFILES'] = AegisRelease::IOS_TARGETS.values.to_h { |id| [id, 'fixture'] }.to_json
      if private_beta
        ENV['AEGIS_IOS_BETA_TEST_NODE_ENABLED'] = 'true'
        ENV['AEGIS_IOS_EXTERNAL_BETA'] = 'true'
      end
      FileUtils.mkdir_p(req.directory)
      _paths, details = fixture_pipeline(req, builder).package_ios
      assert_equal internal_only, details.fetch('testFlightInternalTestingOnly')
      assert_equal true, details.fetch('externalBetaNodes') if private_beta
      assert_equal 'ABCDEFGHIJ', details['appleTeamId']
      assert_equal 'A' * 40, details['certificateSha1']
    ensure
      previous&.each { |key, value| value ? ENV[key] = value : ENV.delete(key) }
    end
  end

  def test_ios_snapshot_includes_committed_shared_resources_and_excludes_local_files
    shared = 'apps/browser/overlay/chrome/browser/resources/aegis/enhancements_shared'
    viewer = 'apps/browser/overlay/chrome/browser/resources/aegis/file_viewer/viewer.js'
    write(viewer, '// 本地文件阅读器')
    write('assets/site-panel/fixture.png', 'city')
    write('fixtures/access/share-links/fixture.json', '{}')
    write('apps/browser/mobile-torrent/torrent.cc', 'torrent')
    write('scripts/release/ios_embedded_core.py', '# tracked Xcode verifier')
    write("#{shared}/viewer.html", '<html>committed viewer</html>')
    write("#{shared}/vendor/purify.min.js", 'committed sanitizer')
    vectors = 'packages/core/src/agent/contracts/v1/agent-contract-v1.vectors.json'
    write(vectors, '{"vectors":[]}')
    git('add', '.')
    git('commit', '-qm', 'shared iOS resource inputs')
    original_digest = AegisRelease.native_inputs_digest(@root)
    write('apps/browser/mobile-torrent/torrent.cc', 'changed torrent')
    refute_equal original_digest, AegisRelease.native_inputs_digest(@root)
    write('apps/browser/mobile-torrent/torrent.cc', 'torrent')
    write('assets/site-panel/local-only.png', '不得进入归档')
    assert_equal original_digest, AegisRelease.native_inputs_digest(@root)
    write("#{shared}/local-only.js", 'must not enter the archive')
    req = request(signing_mode: 'manual')
    builder = Object.new
    builder.define_singleton_method(:update_code_signing_settings) { |**_options| }
    checks = self
    builder.define_singleton_method(:build_app) do |**options|
      snapshot = File.expand_path('../..', File.dirname(options.fetch(:project)))
      checks.assert File.file?(File.join(snapshot, 'scripts/release/ios_embedded_core.py'))
      checks.assert_equal '// 本地文件阅读器', File.read(File.join(snapshot, viewer))
      checks.assert_equal 'city', File.read(File.join(snapshot, 'assets/site-panel/fixture.png'))
      checks.assert_equal '{}', File.read(File.join(snapshot, 'fixtures/access/share-links/fixture.json'))
      checks.refute File.exist?(File.join(snapshot, 'assets/site-panel/local-only.png'))
      checks.assert_equal '<html>committed viewer</html>', File.read(File.join(snapshot, shared, 'viewer.html'))
      checks.assert_equal 'committed sanitizer', File.read(File.join(snapshot, shared, 'vendor/purify.min.js'))
      checks.assert_equal '{"vectors":[]}', File.read(File.join(snapshot, vectors))
      checks.refute File.exist?(File.join(snapshot, shared, 'local-only.js'))
      File.write(File.join(options.fetch(:output_directory), options.fetch(:output_name)), 'fixture IPA')
    end
    keys = %w[AEGIS_APPLE_TEAM_ID AEGIS_IOS_PROFILES AEGIS_IOS_CERT_SHA1 AEGIS_LINK_PRODUCTION_PORTAL]
    previous = keys.to_h { |key| [key, ENV[key]] }
    ENV['AEGIS_APPLE_TEAM_ID'] = 'ABCDEFGHIJ'
    ENV['AEGIS_LINK_PRODUCTION_PORTAL'] = 'https://link.example.com'
    ENV['AEGIS_IOS_CERT_SHA1'] = 'A' * 40
    ENV['AEGIS_IOS_PROFILES'] = AegisRelease::IOS_TARGETS.values.to_h { |id| [id, 'fixture'] }.to_json
    fixture_pipeline(req, builder).package_ios
  ensure
    previous&.each { |key, value| value ? ENV[key] = value : ENV.delete(key) }
  end

  def with_apple_environment
    keys = %w[AEGIS_ASC_KEY_ID AEGIS_ASC_ISSUER_ID AEGIS_ASC_KEY_BASE64]
    previous = keys.to_h { |key| [key, ENV[key]] }
    keys.each { |key| ENV[key] = 'fixture' }
    yield
  ensure
    previous.each { |key, value| value ? ENV[key] = value : ENV.delete(key) }
  end

  def test_testflight_success_does_not_claim_processing_or_external_distribution
    req, sha = package('ios', destination: 'testflight')
    assert_equal 'cloud', req.signing_mode
    refute JSON.parse(File.read(req.manifest_path)).fetch('details').key?('signingMode')
    apple = FakeApple.new
    flow = fixture_pipeline(req, apple)
    commands = []
    flow.define_singleton_method(:run) { |*args, **_options| commands << args; true }
    store = AegisRelease::AppleStore.new(req, apple)
    store.instance_variable_set(:@app, Struct.new(:id).new('fixture'))
    store.define_singleton_method(:authenticate) { true }
    store.define_singleton_method(:exact_build) { nil }
    store.define_singleton_method(:upload_records) { [] }
    flow.define_singleton_method(:store) { store }
    capture_io { flow.upload(sha) }
    verification = commands.find { |args| args[1].end_with?('/verify-signed-ios.py') }
    assert_includes verification, '--certificate-sha1'
    assert_includes verification, 'A'*40
    refute_includes verification, '--signing-mode'
    result = JSON.parse(File.read(File.join(req.directory, 'apple-upload-result.json')))['result']
    assert_equal 'uploaded_processing_unverified', result['status']
    assert_equal false, apple.uploads.first[:distribute_external]
    assert_equal true, apple.uploads.first[:skip_submission]
    assert_equal true, apple.uploads.first[:skip_waiting_for_build_processing]
    capture_io { flow.upload(sha) }
    assert_equal 1, apple.uploads.length
  end

  def test_invalid_ipa_cannot_load_asc_credentials
    req, sha = package('ios', destination: 'testflight')
    flow = fixture_pipeline(req, FakeApple.new)
    authenticated = false
    store = Object.new
    store.define_singleton_method(:authenticate) { authenticated = true }
    flow.define_singleton_method(:store) { store }
    flow.define_singleton_method(:run) { |*_args, **_options| raise AegisRelease::Error, 'invalid IPA' }
    assert_raises(AegisRelease::Error) { flow.upload(sha) }
    assert_equal false, authenticated
  end

  def test_direct_private_beta_upload_rechecks_the_allowance_before_authenticating
    req, original = package('ios', destination: 'testflight', profile: 'beta', signing_mode: 'manual')
    receipt = AegisRelease::Receipt.verify(req, original)
    receipt.fetch('details').merge!('privateBetaTestNode' => true, 'privateBetaQuotaState' => 'verified')
    flow = fixture_pipeline(req, FakeApple.new)
    checked = false
    test = self
    flow.define_singleton_method(:run) do |*args, **options|
      if args.include?('verify-internal')
        checked = true
        test.assert_equal 'verified', args[args.index('--expected-quota') + 1]
        test.assert options.fetch(:clean_env)
        test.assert_empty(options.fetch(:env).keys - %w[AEGIS_IOS_BETA_APPROVED_CATALOGUES SSH_AUTH_SOCK])
        raise AegisRelease::Error, 'account revoked'
      end
      true
    end
    flow.define_singleton_method(:store) { test.flunk 'store credentials reached before successful verification' }
    AegisRelease::Receipt.stub(:verify, receipt) do
      assert_raises(AegisRelease::Error) { flow.upload(original) }
    end
    assert checked
  end

  def test_uncertain_testflight_outcome_preserves_attempt_and_blocks_blind_retry
    req, sha = package('ios', destination: 'testflight')
    apple = FakeApple.new
    apple.fail_upload = true
    flow = fixture_pipeline(req, apple)
    store = AegisRelease::AppleStore.new(req, apple)
    store.instance_variable_set(:@app, Struct.new(:id).new('fixture'))
    store.define_singleton_method(:authenticate) { true }
    store.define_singleton_method(:exact_build) { nil }
    store.define_singleton_method(:upload_records) { [] }
    flow.define_singleton_method(:store) { store }
    assert_raises(AegisRelease::Error) { flow.upload(sha) }
    assert File.file?(File.join(req.directory, 'apple-upload-started.json'))
    refute File.exist?(File.join(req.directory, 'apple-upload-result.json'))
    apple.fail_upload = false
    assert_raises(AegisRelease::Error) { flow.upload(sha) }
    assert_equal 1, apple.uploads.length
  end

  def test_unreadable_permanent_upload_intent_prevents_apple_transport
    req, sha = package('ios', destination: 'testflight')
    apple = FakeApple.new
    flow = fixture_pipeline(req, apple)
    store = AegisRelease::AppleStore.new(req, apple)
    store.instance_variable_set(:@app, Struct.new(:id).new('fixture'))
    store.define_singleton_method(:authenticate) { true }
    store.define_singleton_method(:exact_build) { nil }
    store.define_singleton_method(:upload_records) { [] }
    flow.define_singleton_method(:store) { store }
    write('.artifacts/fail-durable', 'simulate failed remote record readback')
    assert_raises(AegisRelease::Error) { flow.upload(sha) }
    assert_empty apple.uploads
    assert File.file?(File.join(req.directory, 'apple-upload-started.json'))
    refute File.exist?(File.join(req.directory, 'apple-upload-result.json'))
  end
end
