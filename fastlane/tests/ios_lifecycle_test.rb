# frozen_string_literal: true
require_relative 'release_test'
require_relative '../lib/ios_status'

class IosLifecycleTest < ReleaseFixture
  class Api
    attr_reader :calls
    def initialize(&read)
      @read, @calls = read, []
    end
    def collection(path, query = {})
      @calls << [:get, path, query]
      @read.call(path, query)
    end
    def get(path, query = {}) = collection(path, query)
    def patch(path, body)
      @calls << [:patch, path, body]
      { 'data' => body.fetch('data') }
    end
    def post(path, body)
      @calls << [:post, path, body]
      { 'data' => body.fetch('data').merge('id' => 'created') }
    end
  end

  def raw_build(version: '3.2', audience: 'APP_STORE_ELIGIBLE', expired: false, encryption: false)
    { 'data' => [{ 'type' => 'builds', 'id' => 'exact-build', 'attributes' => {
      'version' => '69', 'processingState' => 'VALID', 'expired' => expired,
      'buildAudienceType' => audience, 'usesNonExemptEncryption' => encryption },
      'relationships' => { 'preReleaseVersion' => { 'data' => { 'type' => 'preReleaseVersions', 'id' => 'train' } } } }],
      'included' => [{ 'type' => 'preReleaseVersions', 'id' => 'train', 'attributes' => { 'version' => version, 'platform' => 'IOS' } }] }
  end

  def client(api, **options)
    AegisRelease::AppleStore.new(request(**options), Object.new, api: api, app_id: 'app')
  end

  def test_exact_build_rejects_other_version_train_and_never_selects_latest
    api = Api.new { |path, _| path == 'builds' ? raw_build(version: '9.9') : { 'data' => [] } }
    assert_nil client(api).exact_build
  end

  def test_status_distinguishes_processing_failed_complete_and_absent_uploads
    %w[PROCESSING FAILED COMPLETE NOT_FOUND].each do |state|
      api = Api.new do |path, _|
        path == 'builds' || state == 'NOT_FOUND' ? { 'data' => [] } :
          { 'data' => [{ 'id' => 'upload', 'attributes' => { 'state' => { 'state' => state, 'errors' => [] } } }] }
      end
      assert_equal state, client(api).status.fetch('uploadState')
    end
  end

  def test_alpha_must_read_back_internal_only_and_expired_builds_cannot_distribute
    api = Api.new { |_path, _| raw_build }
    assert_raises(AegisRelease::Error) { client(api, profile: 'alpha').processed_build }
    api = Api.new { |_path, _| raw_build(expired: true) }
    assert_raises(AegisRelease::Error) { client(api).processed_build }
    api = Api.new { |_path, _| raw_build(audience: 'INTERNAL_ONLY') }
    assert_equal 'exact-build', client(api, profile: 'alpha').processed_build.fetch('id')
  end

  def test_wait_stops_on_failed_upload_without_sleep_or_mutation
    api = Api.new do |path, _|
      { 'data' => path == 'builds' ? [] : [{ 'id' => 'u', 'attributes' => { 'state' => { 'state' => 'FAILED' } } }] }
    end
    assert_raises(AegisRelease::Error) { client(api).wait_for_processing(timeout: 1, interval: 1) }
    assert api.calls.all? { |call| call.first == :get }
  end

  def test_existing_processing_upload_blocks_duplicate_binary_before_pilot
    api = Api.new { |path, _| { 'data' => path == 'builds' ? [] : [{ 'id' => 'u' }] } }
    assert_raises(AegisRelease::Error) { client(api).upload('unused.ipa') }
  end

  def with_manual_delivery_fixture(api: nil)
    previous_temp = ENV['RUNNER_TEMP']
    app = AegisRelease::IOS_ASC_APPLICATION_ID
    api ||= Api.new { |_path, _query| { 'data' => [] } }
    req = request(profile: 'beta', destination: 'testflight', signing_mode: 'manual', run_id: 'ios-gh-3802-1')
    store = AegisRelease::AppleStore.new(req, Object.new, api: api, app_id: app)
    store.instance_variable_set(:@api_key, { key_id: 'TESTKEY', issuer_id: '87654321-9999-2222-1111-123456789101',
                                            key: Base64.strict_encode64('fixture key'), is_key_content_base64: true })
    FileUtils.mkdir_p(req.directory)
    ipa = File.join(req.directory, 'Aegis-beta-3.2-69-ios.ipa')
    File.binwrite(ipa, 'signed IPA bytes')
    runner_temp = File.join(@root, '.artifacts', 'runner-temp')
    Dir.mkdir(runner_temp, 0o700)
    ENV['RUNNER_TEMP'] = runner_temp
    yield store, ipa, AegisRelease.digest(ipa), runner_temp, req
  ensure
    previous_temp ? ENV['RUNNER_TEMP'] = previous_temp : ENV.delete('RUNNER_TEMP')
  end

  def test_manual_upload_rechecks_apple_and_sends_a_private_snapshot_with_the_formal_filename
    app = AegisRelease::IOS_ASC_APPLICATION_ID
    apple_reads = ['builds', "apps/#{app}/buildUploads"]
    ordering = []
    api = Api.new do |path, _query|
      ordering << path
      { 'data' => [] }
    end
    with_manual_delivery_fixture(api: api) do |store, ipa, sha, runner_temp|
      transport = lambda do |*argv, **_env|
        ordering << 'transport'
        snapshot = argv[4]
        key_path = argv[argv.index('--p8-file-path') + 1]
        assert_equal ['xcrun', 'altool', '--upload-app', '-f', snapshot, '-t', 'ios'], argv.first(7)
        assert_equal File.basename(ipa), File.basename(snapshot)
        refute File.identical?(snapshot, ipa)
        assert_equal sha, AegisRelease.digest(snapshot)
        assert_equal File.dirname(key_path), File.dirname(snapshot)
        assert_equal runner_temp, File.dirname(File.dirname(snapshot))
        assert_equal 0o700, File.stat(File.dirname(snapshot)).mode & 0o777
        assert_equal 0o400, File.stat(snapshot).mode & 0o777
        assert_equal 'fixture key', File.binread(key_path)
        assert_equal 0o600, File.stat(key_path).mode & 0o777
      end
      AegisRelease.stub(:command, transport) do
        assert_raises(AegisRelease::Error) do
          store.upload_manual_delivery(ipa, sha) do |_send|
            ordering << 'create intent'
            raise AegisRelease::Error, 'create result lost'
          end
        end
        assert_equal [*apple_reads, *apple_reads, 'create intent'], ordering
        assert_empty Dir.children(runner_temp)
        ordering.clear
        store.instance_variable_set(:@admission, -> { ordering << 'source admission' })
        prepare = -> { ordering << 'durable authorization'; -> { ordering << 'local evidence' } }
        store.upload_manual_delivery(ipa, sha, prepare_transfer: prepare) do |send|
          ordering << 'create intent'
          send.call
        end
        assert_equal [*apple_reads, 'source admission', *apple_reads, 'source admission', 'create intent',
                      'durable authorization', 'source admission', 'local evidence', 'transport'], ordering
        assert_empty Dir.children(runner_temp)
      end
    end
  end

  def test_pipeline_journals_the_exact_uploaded_snapshot_after_the_restored_ipa_changes
    previous = ENV['RELEASE_RECOVERABLE']
    ENV['RELEASE_RECOVERABLE'] = 'true'
    with_manual_delivery_fixture do |store, ipa, sha, runner_temp, req|
      digest = AegisRelease::Receipt.create(req, [ipa], AegisRelease.source(req.root),
                                           'appleTeamId' => 'ABCDEFGHIJ', 'certificateSha1' => 'A' * 40,
                                           'provisioningProfiles' => {})
      flow = AegisRelease::Pipeline.new(req, Object.new)
      flow.define_singleton_method(:store) { store }
      flow.define_singleton_method(:run) { |*| true }
      store.define_singleton_method(:authenticate) { true }
      events = []
      flow.define_singleton_method(:admit_source!) do |require_active_upload: false|
        events << 'active upload admission' if require_active_upload
      end
      sent = nil
      real_command = AegisRelease.method(:command)
      fixture = lambda do |*argv, **options|
        if argv.first == 'xcrun'
          events << 'altool'
          assert_equal %w[xcrun altool --upload-app -f], argv.first(4)
          sent = argv.fetch(4)
          assert_equal runner_temp, File.dirname(File.dirname(sent))
          assert_match(/\Aaegis-ios-asc-ios-gh-3802-1-/, File.basename(File.dirname(sent)))
          assert_equal sha, AegisRelease.digest(sent)
          File.binwrite(ipa, 'changed during altool')
          next '{}'
        end
        case argv[2]
        when 'manual-upload-parameters'
          JSON.generate('ipaSha256' => sha)
        when 'upload-start', 'upload-authorize', 'upload-check-local', 'upload-result'
          events << argv[2]
          assert_equal ['--directory', req.directory], argv[3, 2]
          case argv[2]
          when 'upload-start'
            assert_equal 5, argv.length
            assert_equal sha, AegisRelease.digest(ipa)
            assert File.file?(File.join(req.directory, 'apple-upload-started.json'))
          when 'upload-authorize'
            assert_equal 5, argv.length
          when 'upload-check-local'
            assert_equal ['--local-proof', 'fixture proof'], argv.drop(5)
          when 'upload-result'
            assert_equal ['--uploaded-ipa', sent], argv.drop(5)
            assert_equal sha, AegisRelease.digest(sent)
            refute_equal sha, AegisRelease.digest(ipa)
            %w[started result].each do |stage|
              record = File.read(File.join(req.directory, "apple-upload-#{stage}.json"))
              assert_includes record, sha
              refute_includes record, sent
            end
          end
          'fixture proof'
        else
          real_command.call(*argv, **options)
        end
      end
      AegisRelease.stub(:command, fixture) { capture_io { flow.upload(digest) } }
      assert_equal ['upload-start', 'upload-authorize', 'active upload admission', 'upload-check-local', 'altool', 'upload-result'], events
      assert_empty Dir.children(runner_temp)
    end
  ensure
    ENV['RELEASE_RECOVERABLE'] = previous
  end

  def test_manual_upload_refuses_snapshot_errors_before_intent
    with_manual_delivery_fixture do |store, ipa, sha, runner_temp|
      assert_raises(Errno::ENOSPC) do
        IO.stub(:copy_stream, ->(*) { raise Errno::ENOSPC }) do
          store.upload_manual_delivery(ipa, sha) { flunk 'Copy failure must precede intent' }
        end
      end
      assert_empty Dir.children(runner_temp)
      File.binwrite(ipa, 'edited IPA bytes')
      error = assert_raises(AegisRelease::Error) do
        store.upload_manual_delivery(ipa, sha) { flunk 'Digest mismatch must precede intent' }
      end
      assert_match(/IPA snapshot differs from the sealed digest/, error.message)
      assert_empty Dir.children(runner_temp)
    end
  end

  def test_manual_upload_refuses_original_byte_mutation_during_admission
    with_manual_delivery_fixture do |store, ipa, sha, runner_temp|
      authorize = -> { File.binwrite(ipa, 'changed during admission') }
      AegisRelease.stub(:command, ->(*) { flunk 'Changed original must block transport' }) do
        error = assert_raises(AegisRelease::Error) do
          store.upload_manual_delivery(ipa, sha, authorize_transfer: authorize) { |send| send.call }
        end
        assert_match(/IPA bytes changed/, error.message)
      end
      assert_empty Dir.children(runner_temp)
    end
  end

  def test_manual_upload_refuses_an_aliased_original_parent_even_with_the_same_ipa_inode
    with_manual_delivery_fixture do |store, ipa, sha, runner_temp|
      parent = File.dirname(ipa)
      relocated = "#{parent}-relocated"
      identity = store.method(:ipa_file_identity)
      original = identity.call(File.lstat(ipa))
      authorize = lambda do
        File.rename(parent, relocated)
        File.symlink(relocated, parent)
        assert_equal original, identity.call(File.lstat(ipa))
      end
      AegisRelease.stub(:command, ->(*) { flunk 'Aliased original parent must block transport' }) do
        error = assert_raises(AegisRelease::Error) do
          store.upload_manual_delivery(ipa, sha, authorize_transfer: authorize) { |send| send.call }
        end
        assert_match(/Symlink is not allowed in release paths/, error.message)
        error = assert_raises(AegisRelease::Error) do
          store.upload_manual_delivery(ipa, sha) { flunk 'An initially aliased original must block intent' }
        end
        assert_match(/Symlink is not allowed in release paths/, error.message)
      end
      assert_empty Dir.children(runner_temp)
    end
  end

  def test_manual_upload_sends_verified_bytes_when_coarse_identity_misses_an_original_rewrite
    with_manual_delivery_fixture do |store, ipa, sha, runner_temp|
      original = File.binread(ipa)
      edited = 'edited IPA bytes'
      assert_equal original.bytesize, edited.bytesize
      sent = []
      transport = ->(*argv, **_env) { sent << File.binread(argv[4]) }
      coarse_identity = ->(info) { [info.dev, info.ino, info.size] }
      authorize = -> { File.binwrite(ipa, edited) }
      AegisRelease.stub(:command, transport) do
        store.stub(:ipa_file_identity, coarse_identity) do
          store.upload_manual_delivery(ipa, sha, authorize_transfer: authorize) { |send| send.call }
        end
      end
      assert_equal edited, File.binread(ipa)
      assert_equal [original], sent
      assert_empty Dir.children(runner_temp)
    end
  end

  def test_manual_upload_checks_snapshot_path_after_local_authorization
    with_manual_delivery_fixture do |store, ipa, sha, runner_temp|
      prepare = lambda do
        lambda do
          snapshot = Dir.glob(File.join(runner_temp, '*', File.basename(ipa))).fetch(0)
          File.rename(snapshot, "#{snapshot}.original")
          File.symlink("#{snapshot}.original", snapshot)
        end
      end
      AegisRelease.stub(:command, ->(*) { flunk 'Aliased snapshot must block transport' }) do
        error = assert_raises(AegisRelease::Error) do
          store.upload_manual_delivery(ipa, sha, prepare_transfer: prepare) { |send| send.call }
        end
        assert_match(/Symlink is not allowed in release paths/, error.message)
      end
      assert_empty Dir.children(runner_temp)
    end
  end

  def test_manual_upload_refuses_source_that_advanced_during_snapshot_validation_before_intent
    with_manual_delivery_fixture do |store, ipa, sha, runner_temp, req|
      source_current = true
      digest = AegisRelease.method(:digest)
      validate = lambda do |path|
        assert_equal runner_temp, File.dirname(File.dirname(path))
        source_current = false
        digest.call(path)
      end
      store.instance_variable_set(:@admission, -> { raise AegisRelease::Error, 'main advanced during hashing' unless source_current })
      authorize = -> { flunk 'Post-intent authorization must not run' }
      AegisRelease.stub(:command, ->(*) { flunk 'Stale source must block transport' }) do
        AegisRelease.stub(:digest, validate) do
          error = assert_raises(AegisRelease::Error) do
            store.upload_manual_delivery(ipa, sha, authorize_transfer: authorize) { flunk 'Stale source must block intent' }
          end
          assert_match(/main advanced during hashing/, error.message)
        end
      end
      assert_empty Dir.glob(File.join(req.directory, 'apple-upload-*.json'))
      assert_empty Dir.children(runner_temp)
    end
  end

  def test_manual_upload_refuses_same_byte_replacement_during_staging_before_intent
    with_manual_delivery_fixture do |store, ipa, sha, runner_temp, req|
      digest = AegisRelease.method(:digest)
      %i[original snapshot].each do |target|
        validate = lambda do |path|
          replaced = target == :original ? ipa : path
          initial = File.lstat(replaced)
          File.binwrite("#{replaced}.next", File.binread(replaced))
          File.chmod(initial.mode & 0o777, "#{replaced}.next")
          File.rename("#{replaced}.next", replaced)
          refute_equal initial.ino, File.lstat(replaced).ino
          assert_equal sha, digest.call(replaced)
          digest.call(path)
        end
        AegisRelease.stub(:command, ->(*) { flunk 'Replaced IPA must block transport' }) do
          AegisRelease.stub(:digest, validate) do
            error = assert_raises(AegisRelease::Error) do
              store.upload_manual_delivery(ipa, sha) { flunk 'Replaced IPA must block intent' }
            end
            assert_match(/IPA .*changed/, error.message)
          end
        end
        assert_empty Dir.glob(File.join(req.directory, 'apple-upload-*.json'))
        assert_empty Dir.children(runner_temp)
      end
    end
  end

  def test_manual_upload_fallback_admission_still_runs_after_intent
    with_manual_delivery_fixture do |store, ipa, sha, _runner_temp|
      admitted = true
      store.instance_variable_set(:@admission, -> { raise AegisRelease::Error, 'release admission changed' unless admitted })
      AegisRelease.stub(:command, ->(*) { flunk 'Changed admission must block transport' }) do
        error = assert_raises(AegisRelease::Error) do
          store.upload_manual_delivery(ipa, sha) do |send|
            admitted = false
            send.call
          end
        end
        assert_match(/release admission changed/, error.message)
      end
    end
  end

  def test_manual_upload_refuses_insecure_runner_temp_before_intent
    with_manual_delivery_fixture do |store, ipa, sha, runner_temp|
      File.chmod(0o777, runner_temp)
      error = assert_raises(AegisRelease::Error) { store.upload_manual_delivery(ipa, sha) { flunk 'Insecure runner temp must precede intent' } }
      assert_match(/runner-owned temporary storage/, error.message)
      assert_empty Dir.children(runner_temp)
    end
  end

  def test_manual_upload_refuses_apple_conflict_before_intent_even_if_it_appears_during_staging
    upload = { 'id' => 'old-upload', 'attributes' => {
      'cfBundleVersion' => '69', 'cfBundleShortVersionString' => '3.2.0',
      'platform' => 'IOS', 'state' => { 'state' => 'FAILED' } } }
    uploads = []
    api = Api.new { |path, _query| { 'data' => path.end_with?('/buildUploads') ? uploads : [] } }
    with_manual_delivery_fixture(api: api) do |store, ipa, sha, runner_temp|
      digest = AegisRelease.method(:digest)
      validate = lambda do |path|
        uploads << upload
        digest.call(path)
      end
      AegisRelease.stub(:digest, validate) do
        error = assert_raises(AegisRelease::Error) do
          store.upload_manual_delivery(ipa, sha) { flunk 'Apple conflict must precede intent' }
        end
        assert_match(/ASC already contains this iOS build or upload/, error.message)
      end
      assert_equal 4, api.calls.length
      assert_empty Dir.children(runner_temp)
      assert_raises(AegisRelease::Error) do
        store.upload_manual_delivery(ipa, sha) { flunk 'Existing Apple conflict must precede intent' }
      end
      assert_empty Dir.children(runner_temp)
    end
  end

  def test_manual_precheck_keeps_an_exact_first_page_match_if_later_pages_are_unavailable
    app = AegisRelease::IOS_ASC_APPLICATION_ID
    token = Struct.new(:text) { def expired? = false }.new('fixture')
    builds = '/v1/builds'
    uploads = "/v1/apps/#{app}/buildUploads"
    [builds, uploads].each do |occupied_path|
      calls = []
      transport = lambda do |uri, _request|
        calls << [uri.path, uri.query]
        if uri.query == 'page=2'
          { status: 503, body: '{}' }
        else
          data = { 'data' => [] }
          if uri.path == occupied_path
            data = if occupied_path == builds
                     raw_build
                   else
                     { 'data' => [{ 'id' => 'exact-reservation', 'attributes' => {
                       'cfBundleVersion' => '69', 'cfBundleShortVersionString' => '3.2', 'platform' => 'IOS'
                     } }] }
                   end
            data['links'] = { 'next' => "#{AegisRelease::AscApi::ORIGIN}#{occupied_path}?page=2" }
          end
          { status: 200, body: JSON.generate(data) }
        end
      end
      api = AegisRelease::AscApi.new(token: token, transport: transport, read_only: true)
      store = AegisRelease::AppleStore.new(request(profile: 'beta'), Object.new, api: api, app_id: app)
      assert store.manual_delivery_occupied?
      refute_includes calls, [occupied_path, 'page=2']
      assert_raises(AegisRelease::Error) { store.manual_delivery_inventory }
      assert_includes calls, [occupied_path, 'page=2']
    end
  end

  def test_internal_beta_wait_retries_a_temporarily_empty_read_only_inventory
    observed = 0
    app = AegisRelease::IOS_ASC_APPLICATION_ID
    upload_id = '87654321-9999-2222-1111-123456789101'
    checksum_visible = true
    api = Api.new do |path, _query|
      case path
      when 'apps'
        { 'data' => [{ 'id' => app, 'attributes' => { 'bundleId' => AegisRelease::APP_ID } }] }
      when 'builds'
        observed += 1
        observed == 1 ? { 'data' => [] } : raw_build(audience: 'INTERNAL_ONLY')
      when "apps/#{app}/buildUploads"
        rows = [{ 'id' => upload_id, 'relationships' => { 'build' => { 'data' => { 'id' => 'exact-build' } } },
                  'attributes' => { 'cfBundleVersion' => '69', 'cfBundleShortVersionString' => '3.2',
                                    'platform' => 'IOS', 'state' => { 'state' => 'PROCESSING' } } }]
        { 'data' => observed == 1 ? [] : rows }
      when "buildUploads/#{upload_id}/buildUploadFiles"
        raise AegisRelease::Error, 'Apple file receipt unavailable' unless checksum_visible
        { 'data' => [{ 'attributes' => { 'assetType' => 'ASSET', 'uti' => 'com.apple.ipa',
                                       'sourceFileChecksums' => { 'file' => { 'algorithm' => 'SHA_256', 'hash' => 'A' * 64 } } } }] }
      else
        flunk path
      end
    end
    query = AegisRelease::BuildStatus.new(version: '3.2', build: '69', api: api)
    sleeps = []
    result = query.wait_for_delivery_visibility(clock: -> { 0 }, sleeper: ->(seconds) { sleeps << seconds })
    assert_equal [15], sleeps
    assert_equal 'VALID', result['processingState']
    assert_equal 'PROCESSING', result['uploads'].first['state']
    assert_equal 'a' * 64, result['uploads'].first['ipaSha256']
    checksum_visible = false
    partial = query.delivery_inventory(checksum: true)
    assert_equal 'VALID', partial['processingState']
    assert_nil partial['uploads'].first['ipaSha256']
    refute partial['uploads'].first.key?('ipaMd5')
    assert(api.calls.all? { |call| call.first == :get })
  end

  def test_manual_delivery_inventory_extracts_altool_md5_and_file_metadata
    app = AegisRelease::IOS_ASC_APPLICATION_ID
    upload_id = '46918837-0b82-48f2-99c8-3fcc58ec6ce8'
    api = Api.new do |path, _query|
      case path
      when 'apps'
        { 'data' => [{ 'id' => app, 'attributes' => { 'bundleId' => AegisRelease::APP_ID } }] }
      when 'builds'
        raw_build(audience: 'APP_STORE_ELIGIBLE')
      when "apps/#{app}/buildUploads"
        { 'data' => [{ 'id' => upload_id, 'relationships' => { 'build' => { 'data' => { 'id' => 'exact-build' } } },
                       'attributes' => { 'cfBundleVersion' => '69', 'cfBundleShortVersionString' => '3.2',
                                         'platform' => 'IOS', 'state' => { 'state' => 'COMPLETE' } } }] }
      when "buildUploads/#{upload_id}/buildUploadFiles"
        { 'data' => [
          { 'attributes' => { 'assetType' => 'ASSET_DESCRIPTION', 'uti' => 'com.apple.binary-property-list',
                              'fileName' => 'asset-description.xml', 'fileSize' => 5207,
                              'sourceFileChecksums' => { 'file' => nil, 'composite' => { 'algorithm' => 'MD5', 'hash' => 'c8cb-1' } } } },
          { 'attributes' => { 'assetType' => 'ASSET', 'uti' => 'com.apple.ipa',
                              'fileName' => 'Aegis-beta-3.2-69-ios.ipa', 'fileSize' => 39_757_888,
                              'sourceFileChecksums' => { 'file' => { 'algorithm' => 'MD5', 'hash' => '39228C1170B6F4DB52DD6352F0E3C9B0' },
                                                         'composite' => { 'algorithm' => 'MD5', 'hash' => 'e7e5-8' } } } }
        ] }
      else
        flunk path
      end
    end
    query = AegisRelease::BuildStatus.new(version: '3.2', build: '69', api: api)
    result = query.delivery_inventory(checksum: true)
    upload = result.fetch('uploads').first
    assert_nil upload['ipaSha256']
    assert_equal '39228c1170b6f4db52dd6352f0e3c9b0', upload['ipaMd5']
    assert_equal 'Aegis-beta-3.2-69-ios.ipa', upload['ipaFileName']
    assert_equal 39_757_888, upload['ipaFileSize']
  end

  def test_delivery_visibility_never_starts_another_read_at_the_deadline
    query = AegisRelease::BuildStatus.new(version: '3.2', build: '69', api: Object.new)
    now = 0
    reads = 0
    latest = { 'buildId' => nil, 'uploads' => [], 'observedAt' => 'fixture-observation' }
    inventory = lambda do |**options|
      assert_equal true, options[:checksum]
      reads += 1
      now += 105
      latest
    end
    query.stub(:delivery_inventory, inventory) do
      result = query.wait_for_delivery_visibility(timeout: 120, interval: 15, clock: -> { now },
                                                  sleeper: ->(seconds) { now += seconds })
      assert_equal 'fixture-observation', result['observedAt']
      assert_equal 'timed_out', result['waitOutcome']
      assert_equal 120, now
      assert_equal 1, reads
    end
  end

  def test_delivery_visibility_does_not_hide_a_failed_inventory_read
    query = AegisRelease::BuildStatus.new(version: '3.2', build: '69', api: Object.new)
    now = 0
    reads = 0
    inventory = lambda do |**_options|
      reads += 1
      now += 110 if reads == 2
      raise AegisRelease::Error, 'Ambiguous exact ASC build' if reads == 2

      { 'buildId' => nil, 'uploads' => [], 'observedAt' => 'fixture-observation' }
    end
    query.stub(:delivery_inventory, inventory) do
      error = assert_raises(AegisRelease::Error) do
        query.wait_for_delivery_visibility(timeout: 120, interval: 15, clock: -> { now },
                                           sleeper: ->(seconds) { now += seconds })
      end
      assert_match(/Ambiguous exact ASC build/, error.message)
    end
  end

  def test_metadata_validates_every_locale_before_any_mutation
    api = Api.new { |_path, _| raw_build }
    assert_raises(AegisRelease::Error) do
      client(api).validate_metadata!('locales' => { 'en-US' => { 'description' => 'valid' }, 'zh-Hans' => { 'feedbackEmail' => 'forbidden' } })
    end
    refute api.calls.any? { |call| call.first != :get }
  end

  def test_compliance_requires_explicit_boolean_authorization_and_exact_source
    api = Api.new { |_path, _| raw_build(encryption: nil) }
    store = client(api)
    source = AegisRelease.source(@root).fetch('sha')
    scope = AegisRelease.native_inputs_digest(@root)
    declaration = { 'usesNonExemptEncryption' => false, 'sourceSha' => source, 'nativeInputsSha256' => scope, 'authorization' => 'operator reviewed system encryption' }
    assert_equal false, store.validate_compliance!(declaration).fetch('usesNonExemptEncryption')
    [declaration.reject { |k, _| k == 'usesNonExemptEncryption' }, declaration.merge('sourceSha' => '0' * 40),
     declaration.merge('nativeInputsSha256' => '0' * 64), declaration.merge('authorization' => '')].each do |bad|
      assert_raises(AegisRelease::Error) { store.validate_compliance!(bad) }
    end
    refute api.calls.any? { |call| call.first != :get }
  end

  def test_conflicting_existing_encryption_answer_is_preserved
    api = Api.new { |_path, _| raw_build(encryption: true) }
    assert_raises(AegisRelease::Error) { client(api).compliance('usesNonExemptEncryption' => false) }
    refute api.calls.any? { |call| call.first != :get }
  end
  def test_unscoped_compliance_declaration_cannot_be_accepted_even_if_answer_matches
    api = Api.new { |_path, _| raw_build(encryption: false) }
    assert_raises(AegisRelease::Error) { client(api).compliance('usesNonExemptEncryption' => false) }
    refute api.calls.any? { |call| call.first != :get }
  end

  def test_group_type_mismatch_is_rejected_without_mutation
    api = Api.new { |_path, _| { 'data' => [{ 'id' => 'external', 'attributes' => { 'name' => 'group', 'isInternalGroup' => false } }] } }
    assert_raises(AegisRelease::Error) { client(api, destination: 'testflight-internal', groups: 'group').groups }
    refute api.calls.any? { |call| call.first != :get }
  end

  def test_metadata_patch_preserves_contacts_and_other_locales
    localizations = [{ 'id' => 'en', 'attributes' => { 'locale' => 'en-US', 'description' => 'old', 'feedbackEmail' => 'preserve@example.invalid' } },
                     { 'id' => 'zh', 'attributes' => { 'locale' => 'zh-Hans', 'description' => 'untouched' } }]
    api = Api.new do |path, _|
      if path == 'builds'
        raw_build
      elsif path.end_with?('betaAppLocalizations')
        { 'data' => localizations }
      else
        { 'data' => [] }
      end
    end
    api.define_singleton_method(:patch) do |path, body|
      @calls << [:patch, path, body]
      localizations.first['attributes'].merge!(body['data']['attributes'])
      { 'data' => body['data'] }
    end
    result = client(api).metadata('locales' => { 'en-US' => { 'description' => 'new' } })
    assert_equal 'metadata_read_verified', result['status']
    assert_equal 'preserve@example.invalid', localizations.first['attributes']['feedbackEmail']
    assert_equal 'untouched', localizations.last['attributes']['description']
    assert_equal({ 'description' => 'new' }, api.calls.find { |call| call.first == :patch }.last['data']['attributes'])
  end

  def test_status_reports_raw_tester_state_without_claiming_this_build_was_installed
    doc = raw_build
    doc['data'].first['relationships']['betaGroups'] = { 'data' => [{ 'type' => 'betaGroups', 'id' => 'internal' }] }
    doc['included'] << { 'type' => 'betaGroups', 'id' => 'internal', 'attributes' => { 'name' => 'early', 'isInternalGroup' => true } }
    api = Api.new do |path, _|
      if path == 'builds'
        doc
      elsif path.end_with?('/betaTesters')
        { 'data' => [{ 'id' => 'one', 'attributes' => { 'state' => 'INSTALLED' } }, { 'id' => 'two', 'attributes' => { 'state' => 'INVITED' } }] }
      else
        { 'data' => [] }
      end
    end
    result = client(api).status
    assert_equal({ 'INSTALLED' => 1, 'INVITED' => 1 }, result.fetch('groups').first.fetch('testerStates'))
    assert_equal 'not_verified', result.fetch('deviceAcceptance')
  end

  def test_successful_internal_assignment_uses_supported_build_relationship_readback
    doc = raw_build(audience: 'INTERNAL_ONLY')
    selected = { 'id' => 'internal', 'attributes' => { 'name' => 'early', 'isInternalGroup' => true } }
    api = Api.new do |path, _|
      raise AegisRelease::Error, '403: betaGroups does not allow GET_RELATED' if path == 'builds/exact-build/betaGroups'
      if path == 'builds'
        doc
      elsif path.end_with?('/betaTesters')
        { 'data' => [{ 'id' => 'one', 'attributes' => { 'state' => 'INSTALLED' } }] }
      else
        { 'data' => [] }
      end
    end
    api.define_singleton_method(:post) do |path, body|
      @calls << [:post, path, body]
      doc['data'].first['relationships']['betaGroups'] = { 'data' => body.fetch('data') }
      doc['included'] << selected.merge('type' => 'betaGroups')
      {}
    end
    result = client(api, profile: 'alpha', destination: 'testflight-internal', groups: 'early').distribute([selected])
    assert_equal 'testflight_groups_assigned', result.fetch('status')
    assert_equal({ 'INSTALLED' => 1 }, result.fetch('groups').first.fetch('testerStates'))
    assert_equal 1, api.calls.count { |call| call.first == :post }
    refute api.calls.any? { |call| call[1] == 'builds/exact-build/betaGroups' }
  end

end
