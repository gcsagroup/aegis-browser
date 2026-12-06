# frozen_string_literal: true
require 'minitest/autorun'
require 'tmpdir'
require 'json'
require 'fileutils'

class IosStatusCliTest < Minitest::Test
  ROOT = File.expand_path('../..', __dir__)

  def run_cli(directory, environment, preload)
    stdout_path = File.join(directory, 'stdout')
    stderr_path = File.join(directory, 'stderr')
    # Isolate CLI globals and exceptions without launching an external command.
    pid = fork do
      exit_code = 1
      begin
        $stdout.reopen(stdout_path, 'w')
        $stderr.reopen(stderr_path, 'w')
        ENV.update(environment)
        $LOAD_PATH.unshift(directory)
        require preload
        load File.join(ROOT, 'scripts/release/ios-status.rb')
        exit_code = 0
      rescue SystemExit => result
        exit_code = result.status
      rescue StandardError => error
        warn error.full_message
      ensure
        $stdout.flush
        $stderr.flush
        Process.exit!(exit_code) # Do not run the inherited Minitest at_exit hook.
      end
    end
    _, process = Process.wait2(pid)
    [File.read(stdout_path), File.read(stderr_path), process]
  end

  def run_query(state: 'PROCESSING', mode: 'wait', failure: nil)
    Dir.mktmpdir('aegis status cli-') do |directory|
      value = { 'platform' => 'ios', 'version' => '1.0.1', 'build' => '14', 'readOnly' => true,
                'packageProvenanceVerified' => false,
                'remote' => { 'processingState' => state, 'uploadState' => 'COMPLETE', 'expired' => false,
                              'buildId' => 'exact-build', 'uploads' => [], 'groups' => ['private-group'], 'observedAt' => '2026-11-04T00:00:00Z' } }
      File.write(File.join(directory, 'spaceship.rb'), <<~'RUBY')
        module Spaceship
          module ConnectAPI
            class Token
              def self.create(**)
                File.write(File.join(ENV.fetch('STATUS_TEST_ROOT'), 'token-created'), 'fixture')
                Object.new
              end
            end
          end
        end
      RUBY
      preload = File.join(directory, 'preload.rb')
      File.write(preload, "require #{File.join(ROOT, 'fastlane/lib/ios_status').inspect}\n" + <<~'RUBY')
        module AegisRelease
          remove_const(:ROOT)
          ROOT = ENV.fetch('STATUS_TEST_ROOT')
          def self.source(*) = { 'sha' => 'a' * 40, 'tree' => 'b' * 40, 'dirty' => false }
          def self.command(*)
            raise Error, 'Admin required' if ENV['STATUS_TEST_FAILURE'] == 'preflight'
            ''
          end
          class AscApi
            def collection(path, *)
              raise Error, 'Unexpected fixture lookup mode' unless ENV['RELEASE_QUERY_MODE'] == 'manual-precheck'
              case path
              when 'apps'
                { 'data' => [{ 'id' => IOS_ASC_APPLICATION_ID, 'attributes' => { 'bundleId' => APP_ID } }] }
              when 'builds'
                raise Error, 'Build lookups unavailable' if ENV['STATUS_TEST_FAILURE'] == 'build-lookup-with-reservation'
                if %w[upload-lookup-after-build malformed-before-build-match].include?(ENV['STATUS_TEST_FAILURE'])
                  build = { 'id' => 'known-build', 'attributes' => { 'version' => '14' },
                            'relationships' => { 'preReleaseVersion' => { 'data' => { 'id' => 'train' } } } }
                  train = { 'type' => 'preReleaseVersions', 'id' => 'train',
                            'attributes' => { 'version' => '1.0.1', 'platform' => 'IOS' } }
                  incomplete = { 'id' => 'missing-train', 'attributes' => { 'version' => '14' } }
                  rows = ENV['STATUS_TEST_FAILURE'] == 'malformed-before-build-match' ? [incomplete, build] : [build]
                  { 'data' => rows, 'included' => [train] }
                else
                  { 'data' => [] }
                end
              when "apps/#{IOS_ASC_APPLICATION_ID}/buildUploads"
                File.write(File.join(ENV.fetch('STATUS_TEST_ROOT'), 'upload-lookup'), 'fixture')
                if %w[build-lookup-with-reservation malformed-before-upload-match].include?(ENV['STATUS_TEST_FAILURE'])
                  upload = { 'id' => 'known-upload', 'attributes' => {
                    'cfBundleVersion' => '14', 'cfBundleShortVersionString' => '1.0.1',
                    'platform' => 'IOS', 'state' => { 'state' => 'AWAITING_UPLOAD' }
                  } }
                  incomplete = { 'id' => 'missing-version', 'attributes' => { 'cfBundleVersion' => '14', 'platform' => 'IOS' } }
                  rows = ENV['STATUS_TEST_FAILURE'] == 'malformed-before-upload-match' ? [incomplete, upload] : [upload]
                  return { 'data' => rows }
                end
                raise Error, 'Upload lookups unavailable'
              else
                raise Error, 'Unexpected fixture endpoint'
              end
            end
          end
          class BuildStatus
            alias_method :original_wait, :wait
            def wait
              time = 0
              original_wait(timeout: 1, interval: 1, clock: -> { time }, sleeper: ->(seconds) { time += seconds })
            end
            def call
              raise Error, 'ASC response unavailable' if ENV['STATUS_TEST_FAILURE'] == 'network'
              JSON.parse(ENV.fetch('STATUS_TEST_VALUE'))
            end
          end
        end
      RUBY
      summary_path = File.join(directory, 'summary.md')
      text, error, process = run_cli(directory,
        { 'STATUS_TEST_ROOT' => directory, 'STATUS_TEST_VALUE' => JSON.generate(value),
          'STATUS_TEST_FAILURE' => failure, 'RELEASE_VERSION' => '1.0.1', 'RELEASE_BUILD' => '14',
          'RELEASE_QUERY_MODE' => mode, 'GITHUB_STEP_SUMMARY' => summary_path,
          'AEGIS_ASC_KEY_ID' => 'fixture-id', 'AEGIS_ASC_ISSUER_ID' => 'fixture-issuer',
          'AEGIS_ASC_KEY_BASE64' => ['fixture-key'].pack('m0') },
        preload
      )
      report_path = File.join(directory, '.artifacts/ios-status/status.json')
      yield({ text: text, error: error, process: process,
              report: File.file?(report_path) ? JSON.parse(File.read(report_path)) : nil,
              summary: File.file?(summary_path) ? File.read(summary_path) : nil,
              token_created: File.file?(File.join(directory, 'token-created')),
              upload_lookup: File.file?(File.join(directory, 'upload-lookup')) })
    end
  end

  def test_manual_precheck_blocks_known_build_even_if_upload_lookup_would_fail
    run_query(mode: 'manual-precheck', failure: 'upload-lookup-after-build') do |result|
      refute result[:process].success?
      assert_match(/Apple already has this build/, result[:error])
      refute result[:upload_lookup]
    end
    run_query(mode: 'manual-precheck') do |result|
      assert result[:process].success?
      assert_match(/could not confirm build availability/, result[:error])
      assert result[:upload_lookup]
    end
    run_query(mode: 'manual-precheck', failure: 'build-lookup-with-reservation') do |result|
      refute result[:process].success?
      assert_match(/Apple already has this build or upload/, result[:error])
      assert result[:upload_lookup]
    end
  end

  def test_manual_precheck_preserves_a_positive_match_after_an_incomplete_candidate
    %w[malformed-before-build-match malformed-before-upload-match].each do |mode|
      run_query(mode: 'manual-precheck', failure: mode) do |result|
        refute result[:process].success?
        assert_match(/Apple already has this build or upload/, result[:error])
        assert_equal mode == 'malformed-before-upload-match', result[:upload_lookup]
      end
    end
  end

  def test_wait_timeout_retains_pending_evidence_and_still_exits_nonzero
    run_query do |result|
      refute result[:process].success?
      assert_match(/Processing wait timed out/, result[:error])
      report = result.fetch(:report)
      assert_equal 'timed_out', report.fetch('waitOutcome')
      assert_equal 1, report.fetch('waitTimeoutSeconds')
      assert_equal 'PROCESSING', report.dig('remote', 'processingState')
      assert_equal ['1.0.1', '14', 'wait', false], report.values_at('version', 'build', 'queryMode', 'packageProvenanceVerified')
      assert_equal 'a' * 40, report.dig('querySource', 'sha')
      assert_equal report, JSON.parse(result[:text])
      assert_match(/Wait timed out.*last observed Apple state/, result[:summary])
    end
  end

  def test_release_wait_emits_only_the_minimal_status_receipt
    run_query(state: 'VALID', mode: 'release-wait') do |result|
      assert result[:process].success?, result[:error]
      assert_equal 'release-wait', result[:report].fetch('queryMode')
      assert_match(/\A[0-9a-f]{64}\z/, result[:report].dig('remote', 'buildIdentitySha256'))
      refute result[:report]['remote'].key?('uploads')
      refute result[:report]['remote'].key?('groups')
      refute_match(/exact-build|private-group/, result[:text])
    end
    run_query(mode: 'release-wait', failure: 'network') do |result|
      refute result[:process].success?
      assert_nil result[:report]
      refute_match(/ASC response unavailable/, result[:error])
    end
  end

  def test_valid_wait_and_plain_status_keep_their_success_semantics
    [{ state: 'VALID' }, { state: 'PROCESSING', mode: 'status' }].each do |options|
      run_query(**options) do |result|
        assert result[:process].success?, result[:error]
        assert_equal options.fetch(:state), result[:report].dig('remote', 'processingState')
        refute result[:report].key?('waitOutcome')
        refute_match(/Wait timed out/, result[:summary])
      end
    end
  end

  def test_preflight_and_network_errors_are_not_converted_to_timeout_reports
    %w[preflight network].each do |failure|
      run_query(failure: failure) do |result|
        refute result[:process].success?
        assert_nil result[:report]
        assert_nil result[:summary]
        refute_match(/Processing wait timed out/, result[:error])
        refute result[:token_created] if failure == 'preflight'
      end
    end
  end

  def test_unused_mode_still_rejects_an_existing_build
    run_query(mode: 'unused') do |result|
      refute result[:process].success?
      assert_match(/Apple already has this version\/build/, result[:error])
      assert_nil result[:report]
    end
  end
end
