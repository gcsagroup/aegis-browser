# frozen_string_literal: true
require_relative 'asc_api'

module AegisRelease
  def self.native_inputs_digest(root = ROOT)
    names = command('git', 'ls-files', '--', 'apps/ios',
                    'apps/browser/mobile-torrent', 'apps/browser/scripts/bootstrap-torrent-deps.py',
                    'apps/browser/overlay/third_party/aegis_libtorrent', 'assets/site-panel', 'fixtures/access/share-links',
                    'apps/browser/overlay/chrome/browser/resources/aegis/enhancements_shared',
                    'apps/browser/overlay/chrome/browser/resources/aegis/file_viewer',
                    'packages/core/src/agent/contracts/v1/agent-contract-v1.vectors.json', cwd: root).lines.map(&:strip).sort
    require!(!names.empty?, 'Missing native source inputs')
    value = Digest::SHA256.new
    names.each { |name| value.update(name + "\0" + digest(File.join(root, name)) + "\n") }
    value.hexdigest
  end

  IOS_ASC_APPLICATION_ID = '6827988433'

  class AppleStore
    def app_id = @app_id || @app.id

    def upload_records
      @http.collection("apps/#{app_id}/buildUploads", 'filter[cfBundleShortVersionString]' => @request.version,
                       'filter[cfBundleVersion]' => @request.build, 'filter[platform]' => 'IOS')['data']
    end

    def exact_build_document(&pages)
      @http.collection('builds', 'filter[app]' => app_id, 'filter[version]' => @request.build,
                       'include' => 'preReleaseVersion,buildBetaDetail,betaGroups,betaAppReviewSubmission,appStoreVersion', 'limit' => '100', &pages)
    end

    def matching_candidates(rows, first_match:, partial: false)
      unverified = nil
      matches = rows.select do |row|
        match = yield row
        return [row] if first_match && match

        match
      rescue KeyError, TypeError, NoMethodError, AegisRelease::Error => error
        raise unless first_match

        unverified ||= error
        false
      end
      raise unverified if unverified && !partial

      matches
    end
    private :matching_candidates

    def exact_build(strict: false, first_match: false)
      doc = exact_build_document do |page|
        next unless first_match

        match = build_candidates(page, strict: strict, first_match: true, partial: true).first
        return match if match
      end
      rows = build_candidates(doc, strict: strict, first_match: first_match)
      AegisRelease.require!(rows.size <= 1, 'Ambiguous exact ASC build')
      @related = doc.fetch('included', [])
      rows.first
    end

    def build_candidates(doc, strict:, first_match:, partial: false)
      versions = doc.fetch('included', []).select { |r| r['type'] == 'preReleaseVersions' }.to_h { |r| [r['id'], r['attributes']] }
      matching_candidates(doc.fetch('data'), first_match: first_match, partial: partial) do |r|
        train = versions[r.dig('relationships', 'preReleaseVersion', 'data', 'id')]
        if strict
          AegisRelease.require!(r['id'].is_a?(String) && !r['id'].empty? && r.dig('attributes', 'version') == @request.build,
                                'ASC returned an unexpected build identity')
          AegisRelease.require!(train && train['platform'].is_a?(String), 'ASC is missing a candidate build train')
          train['platform'] == 'IOS' && delivery_version_key(train.fetch('version')) == delivery_version_key(@request.version)
        else
          r.dig('attributes', 'version') == @request.build && train && train['version'] == @request.version && train['platform'] == 'IOS'
        end
      end
    end
    private :build_candidates

    def delivery_version_key(value)
      AegisRelease.require!(/\A[0-9]{1,10}\.[0-9]{1,10}(?:\.[0-9]{1,10})?\z/.match?(value), 'Invalid ASC version train')
      parts = value.split('.').map(&:to_i)
      parts.fill(0, parts.length...3)
    end

    def manual_delivery_app!
      AegisRelease.require!(app_id.to_s == IOS_ASC_APPLICATION_ID, 'Unexpected ASC application for manual delivery')
    end

    def manual_delivery_uploads(first_match: false)
      # Include records from every state, including failed uploads and empty reservations.
      response = @http.collection("apps/#{app_id}/buildUploads", 'filter[cfBundleVersion]' => @request.build,
                                  'filter[platform]' => 'IOS', 'include' => 'build') do |page|
        next unless first_match

        matches = upload_candidates(page, first_match: true, partial: true)
        return matches unless matches.empty?
      end
      upload_candidates(response, first_match: first_match)
    end

    def upload_candidates(document, first_match:, partial: false)
      matching_candidates(document.fetch('data'), first_match: first_match, partial: partial) do |row|
        attrs = row.fetch('attributes')
        AegisRelease.require!(attrs['cfBundleVersion'] == @request.build && attrs['platform'] == 'IOS',
                              'ASC returned an unexpected upload identity')
        delivery_version_key(attrs.fetch('cfBundleShortVersionString')) == delivery_version_key(@request.version)
      end
    end
    private :upload_candidates

    def manual_delivery_occupied?
      manual_delivery_app!
      build_error = nil
      begin
        return true if exact_build(strict: true, first_match: true)
      rescue StandardError => error
        build_error = error
      end
      return true unless manual_delivery_uploads(first_match: true).empty?
      raise build_error if build_error

      false
    end

    def manual_delivery_inventory(checksum: false)
      manual_delivery_app!
      observed = Time.now.utc.iso8601
      build = exact_build(strict: true)
      related = @related
      uploads = manual_delivery_uploads.map do |row|
        id = row.fetch('id')
        linked = row.dig('relationships', 'build', 'data', 'id')
        attrs = row.fetch('attributes')
        file = checksum && build && linked == build.fetch('id') ? delivery_ipa_file(id) : {}
        entry = { 'id' => id, 'state' => attrs.dig('state', 'state'), 'buildId' => linked,
                  'ipaSha256' => file[:sha256],
                  'errors' => Array(attrs.dig('state', 'errors')).map { |error| error.slice('code', 'title') } }
        entry['ipaMd5'] = file[:md5] if file[:md5]
        entry['ipaFileName'] = file[:name] if file[:name]
        entry['ipaFileSize'] = file[:size] if file[:size]
        entry
      end
      attrs = build ? build.fetch('attributes') : {}
      detail_id = build&.dig('relationships', 'buildBetaDetail', 'data', 'id')
      detail = related.find { |row| row['type'] == 'buildBetaDetails' && row['id'] == detail_id }
      { 'version' => @request.version, 'build' => @request.build, 'appId' => app_id.to_s,
        'buildId' => build&.fetch('id'), 'processingState' => attrs.fetch('processingState', 'NOT_FOUND'),
        'expired' => attrs['expired'], 'buildAudienceType' => attrs['buildAudienceType'],
        'internalState' => detail&.dig('attributes', 'internalBuildState'), 'uploads' => uploads, 'observedAt' => observed }
    end

    def delivery_ipa_file(upload_id)
      files = upload_files(upload_id).map { |row| row.fetch('attributes') }.select do |attrs|
        attrs['assetType'] == 'ASSET' && attrs['uti'] == 'com.apple.ipa'
      end
      return {} unless files.size == 1
      file = files.first
      checksum = file.dig('sourceFileChecksums', 'file')
      algorithm = checksum && checksum['algorithm']
      hash = checksum && checksum['hash']
      result = {}
      result[:sha256] = hash.downcase if algorithm == 'SHA_256' && /\A[0-9a-fA-F]{64}\z/.match?(hash)
      result[:md5] = hash.downcase if algorithm == 'MD5' && /\A[0-9a-fA-F]{32}\z/.match?(hash)
      result[:name] = file['fileName'] if file['fileName'].is_a?(String) && !file['fileName'].empty?
      result[:size] = file['fileSize'] if file['fileSize'].is_a?(Integer) && file['fileSize'].positive?
      result
    rescue AegisRelease::Error
      # A missing or unreadable Apple file receipt leaves provenance unverified.
      {}
    end

    def delivery_ipa_checksum(upload_id)
      delivery_ipa_file(upload_id)[:sha256]
    end

    def processed_build
      item = exact_build
      attrs = item && item.fetch('attributes')
      AegisRelease.require!(attrs && attrs['processingState'] == 'VALID' && attrs['expired'] == false,
                            'Exact build must be VALID and unexpired; run status/wait')
      expected = @request.profile == 'alpha' ? 'INTERNAL_ONLY' : 'APP_STORE_ELIGIBLE'
      AegisRelease.require!(attrs['buildAudienceType'] == expected, 'Build audience differs from package profile')
      item
    end

    def ready_build
      item = processed_build
      AegisRelease.require!([true, false].include?(item.dig('attributes', 'usesNonExemptEncryption')), 'Complete explicit export compliance before distribution/review')
      item
    end

    def status
      # A conservative timestamp for the build read, before subsequent upload and group requests.
      build_read_at = Time.now.utc.iso8601
      item = exact_build
      uploads = upload_records
      attrs = item ? item.fetch('attributes') : {}
      detail_id = item&.dig('relationships', 'buildBetaDetail', 'data', 'id')
      detail = @related.find { |r| r['type'] == 'buildBetaDetails' && r['id'] == detail_id }&.fetch('attributes', {}) || {}
      version_id = item&.dig('relationships', 'appStoreVersion', 'data', 'id')
      version = @related.find { |r| r['type'] == 'appStoreVersions' && r['id'] == version_id }&.fetch('attributes', {}) || {}
      states = uploads.map { |r| r.dig('attributes', 'state', 'state') }.compact.uniq
      group_rows = (item&.dig('relationships', 'betaGroups', 'data') || []).map do |relation|
        group = @related.find { |r| r['type'] == 'betaGroups' && r['id'] == relation['id'] }
        testers = @http.collection("betaGroups/#{relation.fetch('id')}/betaTesters").fetch('data')
        { 'id' => relation.fetch('id'), 'name' => group&.dig('attributes', 'name'),
          'isInternalGroup' => group&.dig('attributes', 'isInternalGroup'), 'testerCount' => testers.size,
          'testerStates' => testers.group_by { |t| t.dig('attributes', 'state') || 'UNKNOWN' }.transform_values(&:size) }
      end
      { 'appId' => app_id, 'buildId' => item&.fetch('id'), 'processingState' => attrs.fetch('processingState', 'NOT_FOUND'),
        'buildAudienceType' => attrs['buildAudienceType'], 'expired' => attrs['expired'],
        'usesNonExemptEncryption' => attrs['usesNonExemptEncryption'], 'uploadState' => states.empty? ? 'NOT_FOUND' : states.join(','),
        'uploads' => uploads, 'groups' => group_rows, 'internalState' => detail['internalBuildState'], 'externalState' => detail['externalBuildState'],
        'appStoreState' => version['appStoreState'], 'appVersionState' => version['appVersionState'], 'releaseType' => version['releaseType'],
        'betaGroupIds' => item&.dig('relationships', 'betaGroups', 'data')&.map { |r| r['id'] } || [],
        'observedAt' => build_read_at, 'deviceAcceptance' => 'not_verified' }
    end

    def wait_for_processing(timeout: 1800, interval: 15)
      AegisRelease.require!((1..3600).cover?(timeout) && (1..60).cover?(interval), 'Invalid wait bounds')
      deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + timeout
      loop do
        result = status
        AegisRelease.require!(!result['uploadState'].split(',').include?('FAILED') &&
                              !%w[FAILED INVALID].include?(result['processingState']), 'Apple rejected this upload/build; inspect status; do not reupload automatically')
        if result['processingState'] == 'VALID'
          processed_build
          return result
        end
        remaining = deadline - Process.clock_gettime(Process::CLOCK_MONOTONIC)
        AegisRelease.require!(remaining.positive?, 'Exact build still processing; bounded wait expired; no retry performed')
        sleep [interval, remaining].min
      end
    end

    def groups
      AegisRelease.require!(!@request.groups.empty?, 'Distribution requires explicit existing groups')
      all = @http.collection("apps/#{app_id}/betaGroups").fetch('data')
      @request.groups.map do |name|
        matches = all.select { |g| g.dig('attributes', 'name') == name }
        AegisRelease.require!(matches.size == 1, 'TestFlight group missing or ambiguous')
        group = matches.first
        AegisRelease.require!(group.dig('attributes', 'isInternalGroup') == (@request.destination == 'testflight-internal'), 'Group type differs from destination')
        group
      end
    end

    def distribute(selected = groups)
      item = ready_build
      external = @request.destination == 'testflight-external'
      # Resolve IDs before journaling. Submit external beta review only on this explicit route.
      @http.post('betaAppReviewSubmissions', 'data' => { 'type' => 'betaAppReviewSubmissions',
                 'relationships' => { 'build' => { 'data' => { 'type' => 'builds', 'id' => item.fetch('id') } } } }) if external
      @http.post("builds/#{item.fetch('id')}/relationships/betaGroups", 'data' => selected.map { |g| { 'type' => 'betaGroups', 'id' => g.fetch('id') } })
      # Apple permits CREATE/DELETE on this relationship, but rejects GET_RELATED.
      # Read the exact train/build again with its included betaGroups linkage.
      observed = processed_build
      AegisRelease.require!(observed.fetch('id') == item.fetch('id'), 'Build identity changed during assignment')
      assigned = (observed.dig('relationships', 'betaGroups', 'data') || []).map { |g| g.fetch('id') }
      AegisRelease.require!((selected.map { |g| g.fetch('id') } - assigned).empty?, 'Group assignment is unconfirmed; reconcile before retry')
      testers = selected.map do |g|
        rows = @http.collection("betaGroups/#{g.fetch('id')}/betaTesters").fetch('data')
        { 'id' => g.fetch('id'), 'name' => g.dig('attributes', 'name'), 'testerCount' => rows.size,
          'testerStates' => rows.group_by { |t| t.dig('attributes', 'state') || 'UNKNOWN' }.transform_values(&:size) }
      end
      status.merge('status' => 'testflight_groups_assigned', 'groups' => testers, 'betaReviewRequested' => external,
                   'testerAvailability' => 'see internal/external state; tester state does not prove installation of this build')
    end

    def validate_metadata!(value)
      AegisRelease.require!(value.is_a?(Hash) && value.keys == ['locales'] && value['locales'].is_a?(Hash) && !value['locales'].empty?, 'Metadata requires only a nonempty locales object')
      value['locales'].each do |locale, fields|
        AegisRelease.require!(/\A[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}\z/.match?(locale) && fields.is_a?(Hash) && !fields.empty? &&
                              (fields.keys - %w[description whatsNew]).empty?, 'Unsupported locale or Beta metadata field')
        fields.each_value { |v| AegisRelease.require!(v.is_a?(String) && !v.strip.empty? && v.length <= 4000 && !v.include?("\0"), 'Invalid Beta metadata text') }
      end
      value
    end

    def metadata(value)
      validate_metadata!(value)
      item = processed_build
      # Fetch both collections before any write. Never send contact/listing fields.
      collections = {
        'description' => ['betaAppLocalizations', 'app', app_id, @http.collection("apps/#{app_id}/betaAppLocalizations").fetch('data')],
        'whatsNew' => ['betaBuildLocalizations', 'build', item.fetch('id'), @http.collection("builds/#{item.fetch('id')}/betaBuildLocalizations").fetch('data')]
      }
      value.fetch('locales').each do |locale, fields|
        fields.each do |field, text|
          type, relation, id, existing = collections.fetch(field)
          rows = existing.select { |r| r.dig('attributes', 'locale') == locale }
          AegisRelease.require!(rows.size <= 1, 'Ambiguous Beta localization')
          next if rows.first&.dig('attributes', field) == text
          if rows.first
            @http.patch("#{type}/#{rows.first.fetch('id')}", 'data' => { 'type' => type, 'id' => rows.first.fetch('id'), 'attributes' => { field => text } })
          else
            @http.post(type, 'data' => { 'type' => type, 'attributes' => { 'locale' => locale, field => text },
                        'relationships' => { relation => { 'data' => { 'type' => relation == 'app' ? 'apps' : 'builds', 'id' => id } } } })
          end
        end
      end
      collections.each do |field, (type, relation, id, _)|
        rows = @http.collection("#{relation == 'app' ? 'apps' : 'builds'}/#{id}/#{type}").fetch('data')
        value['locales'].each do |locale, fields|
          next unless fields.key?(field)
          AegisRelease.require!(rows.count { |r| r.dig('attributes', 'locale') == locale && r.dig('attributes', field) == fields[field] } == 1, 'Beta metadata readback mismatch; reconcile before retry')
        end
      end
      { 'status' => 'metadata_read_verified', 'buildId' => item.fetch('id'), 'locales' => value['locales'].keys, 'contactsModified' => false }
    end

    def validate_compliance!(value)
      AegisRelease.require!(value.is_a?(Hash) && value.keys.sort == %w[authorization nativeInputsSha256 sourceSha usesNonExemptEncryption].sort &&
                            [true, false].include?(value['usesNonExemptEncryption']) && value['authorization'].is_a?(String) &&
                            !value['authorization'].strip.empty? && value['authorization'].size <= 1000, 'Explicit authorized encryption declaration required')
      AegisRelease.require!(value['sourceSha'] == AegisRelease.source(@request.root).fetch('sha') &&
                            value['nativeInputsSha256'] == AegisRelease.native_inputs_digest(@request.root), 'Compliance declaration source/native scope mismatch')
      value
    end

    def compliance(value)
      validate_compliance!(value)
      item = processed_build
      current = item.dig('attributes', 'usesNonExemptEncryption')
      desired = value.fetch('usesNonExemptEncryption')
      AegisRelease.require!(current.nil? || current == desired, 'Existing encryption answer conflicts; preserve operator answer')
      if current.nil?
        @http.patch("builds/#{item.fetch('id')}", 'data' => { 'type' => 'builds', 'id' => item.fetch('id'), 'attributes' => { 'usesNonExemptEncryption' => desired } })
      end
      AegisRelease.require!(processed_build.dig('attributes', 'usesNonExemptEncryption') == desired, 'Compliance readback mismatch; reconcile before retry')
      { 'status' => 'compliance_read_verified', 'buildId' => item.fetch('id'), 'usesNonExemptEncryption' => desired }
    end
  end
end
