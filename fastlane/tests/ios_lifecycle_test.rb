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

  def test_internal_beta_checks_apple_before_intent_and_sends_the_formal_filename
    app = AegisRelease::IOS_ASC_APPLICATION_ID
    ordering = []
    uploads = []
    api = Api.new do |path, _query|
      ordering << path
      { 'data' => path == "apps/#{app}/buildUploads" ? uploads : [] }
    end
    store = AegisRelease::AppleStore.new(request(profile: 'beta'), Object.new, api: api, app_id: app)
    store.instance_variable_set(:@api_key, { key_id: 'TESTKEY', issuer_id: '87654321-9999-2222-1111-123456789101',
                                            key: Base64.strict_encode64('fixture key'), is_key_content_base64: true })
    ipa = File.join(@root, 'Aegis-beta-3.2-69-ios.ipa')
    File.binwrite(ipa, 'signed IPA bytes')
    sha = AegisRelease.digest(ipa)
    runner_temp = File.join(@root, 'runner-temp')
    Dir.mkdir(runner_temp, 0o700)
    previous_temp = ENV['RUNNER_TEMP']
    ENV['RUNNER_TEMP'] = runner_temp
    key_path = nil
    transport = lambda do |*argv, **_env|
      ordering << 'transport'
      assert_equal ['xcrun', 'altool', '--upload-app', '-f', ipa, '-t', 'ios'], argv.first(7)
      assert_equal sha, AegisRelease.digest(argv[4])
      key_path = argv[argv.index('--p8-file-path') + 1]
      assert_equal runner_temp, File.dirname(File.dirname(key_path))
      assert_equal 0o700, File.stat(File.dirname(key_path)).mode & 0o777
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
      assert_equal ['builds', "apps/#{app}/buildUploads", 'create intent'], ordering
      assert_empty Dir.children(runner_temp)
      ordering.clear
      store.instance_variable_set(:@admission, -> { ordering << 'source admission' })
      prepare = -> { ordering << 'durable authorization'; -> { ordering << 'local evidence' } }
      store.upload_manual_delivery(ipa, sha, prepare_transfer: prepare) do |send|
        ordering << 'create intent'
        send.call
      end
      assert_equal ['builds', "apps/#{app}/buildUploads", 'source admission', 'create intent',
                    'durable authorization', 'source admission', 'local evidence', 'transport'], ordering
      refute File.exist?(key_path)
      assert_empty Dir.children(runner_temp)
      ordering.clear
      error = assert_raises(AegisRelease::Error) do
        store.upload_manual_delivery(ipa, sha, authorize_transfer: -> { File.binwrite(ipa, 'changed during admission') }) do |send|
          send.call
        end
      end
      assert_match(/IPA bytes changed/, error.message)
      refute_includes ordering, 'transport'
      File.binwrite(ipa, 'signed IPA bytes')
      ordering.clear
      source_current = true
      digest = Digest::SHA256.new
      real_update = digest.method(:update)
      digest.define_singleton_method(:update) do |bytes|
        source_current = false
        real_update.call(bytes)
      end
      error = assert_raises(AegisRelease::Error) do
        Digest::SHA256.stub(:new, digest) do
          store.upload_manual_delivery(ipa, sha, authorize_transfer: -> {
            raise AegisRelease::Error, 'main advanced during hashing' unless source_current
          }) { |send| send.call }
        end
      end
      assert_match(/main advanced during hashing/, error.message)
      refute_includes ordering, 'transport'
      ordering.clear
      admitted = true
      store.instance_variable_set(:@admission, -> { raise AegisRelease::Error, 'release admission changed' unless admitted })
      error = assert_raises(AegisRelease::Error) do
        store.upload_manual_delivery(ipa, sha) do |send|
          ordering << 'create intent'
          admitted = false
          send.call
        end
      end
      assert_match(/release admission changed/, error.message)
      assert_equal ['builds', "apps/#{app}/buildUploads", 'create intent'], ordering
      store.instance_variable_set(:@admission, nil)
      ordering.clear
      File.chmod(0o777, runner_temp)
      error = assert_raises(AegisRelease::Error) { store.upload_manual_delivery(ipa, sha) { flunk 'Insecure runner temp must precede intent' } }
      assert_match(/runner-owned temporary storage/, error.message)
      assert_empty Dir.children(runner_temp)
      File.chmod(0o700, runner_temp)
      ordering.clear
      uploads << { 'id' => 'old-upload', 'attributes' => {
        'cfBundleVersion' => '69', 'cfBundleShortVersionString' => '3.2.0',
        'platform' => 'IOS', 'state' => { 'state' => 'FAILED' } } }
      assert_raises(AegisRelease::Error) { store.upload_manual_delivery(ipa, sha) { flunk 'Apple conflict must precede intent' } }
      assert_equal ['builds', "apps/#{app}/buildUploads"], ordering
    end
  ensure
    previous_temp ? ENV['RUNNER_TEMP'] = previous_temp : ENV.delete('RUNNER_TEMP')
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
    assert(api.calls.all? { |call| call.first == :get })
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
