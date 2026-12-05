# frozen_string_literal: true
require_relative 'release_test'
require_relative 'ios_lifecycle_test'
require_relative '../lib/ios_status'

class IosStatusTest < Minitest::Test
  Api = IosLifecycleTest::Api

  def raw_build(audience: 'APP_STORE_ELIGIBLE')
    { 'data' => [{ 'type' => 'builds', 'id' => 'exact-build', 'attributes' => {
      'version' => '69', 'processingState' => 'VALID', 'expired' => false,
      'buildAudienceType' => audience, 'usesNonExemptEncryption' => false },
      'relationships' => { 'preReleaseVersion' => { 'data' => { 'type' => 'preReleaseVersions', 'id' => 'train' } } } }],
      'included' => [{ 'type' => 'preReleaseVersions', 'id' => 'train', 'attributes' => { 'version' => '3.2', 'platform' => 'IOS' } }] }
  end

  def query_api(document = raw_build)
    Api.new do |path, query|
      case path
      when 'apps'
        assert_equal 'com.gcsa.aegis', query.fetch('filter[bundleId]')
        { 'data' => [{ 'id' => 'app', 'attributes' => { 'bundleId' => 'com.gcsa.aegis' } }] }
      when 'builds' then document
      else { 'data' => [] }
      end
    end
  end

  def test_query_reads_exact_apple_identity_without_artifacts_or_guessed_profile
    %w[APP_STORE_ELIGIBLE INTERNAL_ONLY].each do |audience|
      api = query_api(raw_build(audience: audience))
      value = AegisRelease::BuildStatus.new(version: '3.2', build: '69', api: api).call
      assert_equal audience, value.dig('remote', 'buildAudienceType')
      assert_equal 'VALID', value.dig('remote', 'processingState')
      assert_equal false, value['packageProvenanceVerified']
      refute value.key?('profile')
      assert api.calls.all? { |row| row.first == :get }
    end
  end

  def test_no_latest_fallback_and_ambiguous_app_or_build_fails
    value = AegisRelease::BuildStatus.new(version: '9.9', build: '69', api: query_api).call
    assert_equal 'NOT_FOUND', value.dig('remote', 'processingState')
    [[], [{ 'id' => 'wrong', 'attributes' => { 'bundleId' => 'other' } }]].each do |apps|
      api = Api.new { |*, **| { 'data' => apps } }
      assert_raises(AegisRelease::Error) { AegisRelease::BuildStatus.new(version: '3.2', build: '69', api: api).call }
    end
    doc = raw_build
    doc['data'] *= 2
    assert_raises(AegisRelease::Error) { AegisRelease::BuildStatus.new(version: '3.2', build: '69', api: query_api(doc)).call }
  end

  def test_invalid_identifiers_fail_before_any_network_read
    api = Api.new { raise 'Network must not be called' }
    [['3.2', '01'], ['3.2', ''], ["3.2\n", '1'], ['$(id)', '1'], ['3.2', '1;id']].each do |version, build|
      assert_raises(AegisRelease::Error) { AegisRelease::BuildStatus.new(version: version, build: build, api: api) }
    end
    assert_empty api.calls
  end
  def test_read_only_wait_stops_at_valid_and_never_selects_another_build
    query = AegisRelease::BuildStatus.new(version: '3.2', build: '69', api: query_api)
    rows = [
      { 'remote' => { 'processingState' => 'PROCESSING', 'uploadState' => 'COMPLETE' } },
      { 'remote' => { 'processingState' => 'VALID', 'uploadState' => 'COMPLETE', 'expired' => false } }
    ]
    query.define_singleton_method(:call) { rows.shift }
    time = 0
    result = query.wait(timeout: 30, interval: 15, clock: -> { time }, sleeper: ->(seconds) { time += seconds })
    assert_equal 'VALID', result.dig('remote', 'processingState')
    assert_equal 15, time
  end

  def test_default_wait_allows_apple_processing_beyond_five_minutes_without_mutation
    document = raw_build
    document['data'].first['attributes']['processingState'] = 'PROCESSING'
    api = query_api(document)
    query = AegisRelease::BuildStatus.new(version: '3.2', build: '69', api: api)
    time = 0
    result = query.wait(clock: -> { time }, sleeper: lambda { |seconds|
      time += seconds
      document['data'].first['attributes']['processingState'] = 'VALID' if time >= 900
    })
    assert_equal 900, time
    assert_equal 'VALID', result.dig('remote', 'processingState')
    assert_equal ['3.2', '69'], result.values_at('version', 'build')
    assert_equal false, result.fetch('packageProvenanceVerified')
    assert api.calls.all? { |row| row.first == :get }
  end

  def test_wait_rejects_absent_failed_expired_and_times_out_without_upload
    [ ['NOT_FOUND', 'NOT_FOUND', false], ['INVALID', 'COMPLETE', false], ['PROCESSING', 'FAILED', false], ['VALID', 'COMPLETE', true] ].each do |state, upload, expired|
      query = AegisRelease::BuildStatus.new(version: '3.2', build: '69', api: query_api)
      query.define_singleton_method(:call) { { 'remote' => { 'processingState' => state, 'uploadState' => upload, 'expired' => expired } } }
      assert_raises(AegisRelease::Error) { query.wait }
    end
    query = AegisRelease::BuildStatus.new(version: '3.2', build: '69', api: query_api)
    query.define_singleton_method(:call) { { 'remote' => { 'processingState' => 'PROCESSING', 'uploadState' => 'COMPLETE' } } }
    time = 0
    error = assert_raises(AegisRelease::BuildStatus::WaitTimeout) { query.wait(timeout: 1, interval: 1, clock: -> { time }, sleeper: ->(seconds) { time += seconds }) }
    assert_equal 1, time
    assert_equal 1, error.timeout
    assert_equal 'PROCESSING', error.status.dig('remote', 'processingState')
    assert_match(/no upload or retry performed/, error.message)
  end

  def test_default_wait_still_expires_and_rejects_unbounded_waits
    document = raw_build
    document['data'].first['attributes']['processingState'] = 'PROCESSING'
    api = query_api(document)
    query = AegisRelease::BuildStatus.new(version: '3.2', build: '69', api: api)
    time = 0
    error = assert_raises(AegisRelease::BuildStatus::WaitTimeout) do
      query.wait(clock: -> { time }, sleeper: ->(seconds) { time += seconds })
    end
    assert_equal 1800, time
    assert_equal 1800, error.timeout
    assert_equal ['3.2', '69'], error.status.values_at('version', 'build')
    assert api.calls.all? { |row| row.first == :get }
    [[0, 15], [1801, 15], [30, 0], [30, 31]].each do |timeout, interval|
      before = api.calls.size
      assert_raises(AegisRelease::Error) { query.wait(timeout: timeout, interval: interval) }
      assert_equal before, api.calls.size
    end
  end

  def visibility_query(&transport)
    token = Object.new
    def token.expired? = false
    def token.text = 'offline-test'
    api = AegisRelease::AscApi.new(token: token, read_only: true, transport: transport)
    AegisRelease::BuildStatus.new(version: '3.2', build: '69', api: api)
  end

  def test_delivery_wait_caps_slow_initial_app_lookup_without_reported_apple_absence
    calls = []
    query = visibility_query do |uri, request|
      calls << [uri.path, request.method]
      sleep 2
      flunk 'The initial app lookup should have been interrupted'
    end
    result = query.wait_for_delivery_visibility(timeout: 0.1, sleeper: ->(_seconds) { flunk 'No poll sleep expected' })
    assert_equal({ 'version' => '3.2', 'build' => '69', 'waitOutcome' => 'timed_out',
                   'waitTimeoutSeconds' => 0.1, 'waitReadIncomplete' => true }, result)
    assert_equal [['/v1/apps', 'GET']], calls
  end

  def test_delivery_wait_caps_later_pagination_and_retains_last_completed_inventory
    app = AegisRelease::IOS_ASC_APPLICATION_ID
    lookup = 0
    offset = 0
    monotonic = -> { Process.clock_gettime(Process::CLOCK_MONOTONIC) }
    calls = []
    next_page = 'https://api.appstoreconnect.apple.com/v1/builds?cursor=next'
    query = visibility_query do |uri, request|
      assert_equal 'GET', request.method
      calls << uri.path
      page = case uri.path
             when '/v1/apps'
               lookup += 1
               { 'data' => [{ 'id' => app, 'attributes' => { 'bundleId' => AegisRelease::APP_ID } }] }
             when '/v1/builds'
               if uri.query == 'cursor=next'
                 sleep 2
                 flunk 'The later inventory page should have been interrupted'
               end
               lookup == 1 ? { 'data' => [] } : raw_build.merge('links' => { 'next' => next_page })
             when "/v1/apps/#{app}/buildUploads"
               assert_equal 1, lookup
               { 'data' => [] }
             else
               flunk uri.path
             end
      { status: 200, body: JSON.generate(page) }
    end
    first_observed = Time.utc(2026, 12, 5, 0, 0, 0)
    started = monotonic.call
    result = Time.stub(:now, -> { first_observed + lookup - 1 }) do
      query.wait_for_delivery_visibility(timeout: 1, interval: 0.75, clock: -> { monotonic.call + offset },
                                         sleeper: ->(seconds) { offset += seconds })
    end
    assert_operator monotonic.call - started, :<, 0.9
    assert_equal [ '/v1/apps', '/v1/builds', "/v1/apps/#{app}/buildUploads", '/v1/apps', '/v1/builds', '/v1/builds' ], calls
    assert_equal ['timed_out', 1, true], result.values_at('waitOutcome', 'waitTimeoutSeconds', 'waitReadIncomplete')
    assert_equal [app, first_observed.iso8601, nil, 'NOT_FOUND', []],
                 result.values_at('appId', 'observedAt', 'buildId', 'processingState', 'uploads')
  end

  def test_missing_forwarded_credentials_fail_before_token_construction_without_echoing_values
    env = { 'AEGIS_ASC_KEY_ID' => 'fixture-id', 'AEGIS_ASC_ISSUER_ID' => 'fixture-issuer', 'AEGIS_ASC_KEY_BASE64' => Base64.strict_encode64('fixture-key') }
    assert_equal 'fixture-key', AegisRelease::BuildStatus.token_options(env).fetch(:key)
    env.each_key do |name|
      ['', nil].each do |missing|
        error = assert_raises(AegisRelease::Error) { AegisRelease::BuildStatus.token_options(env.merge(name => missing)) }
        assert_match(/credentials missing/, error.message)
        refute_match(/fixture-key|fixture-id|fixture-issuer/, error.message)
      end
    end
    assert_raises(AegisRelease::Error) { AegisRelease::BuildStatus.token_options(env.merge('AEGIS_ASC_KEY_BASE64' => '***invalid***')) }
  end

end
