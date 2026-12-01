# frozen_string_literal: true

require 'json'

ready = ENV.fetch('ANDROID_RUNNERS_READY', '')
arch = ENV.fetch('AEGIS_ANDROID_RUNNER_ARCH', '')
experimental = ENV.fetch('AEGIS_ANDROID_EXPERIMENTAL_ARM64', '')
abort 'Android release runners are not marked ready' unless ready == 'true'
name = ENV.fetch('AEGIS_ANDROID_RELEASE_RUNNER_NAME', '')
abort 'Android delivery requires a dedicated runner name' unless name.match?(/\A[a-z0-9][a-z0-9-]{0,63}\z/)

labels = case arch
         when 'x64'
           %w[self-hosted Linux X64 aegis-android-linux-x64]
         when 'arm64'
           abort 'Android ARM64 runners are experimental' unless experimental == 'true'
           %w[self-hosted Linux ARM64 aegis-android-linux-arm64]
         else
           abort 'Android runner architecture must be x64 or arm64'
         end
labels << "aegis-android-host-#{name}"
puts "runner=#{labels.to_json}"
puts "runner_name=#{name}"

signer = ENV.fetch('AEGIS_ANDROID_SIGNER_RUNNER_NAME', '')
if signer.empty?
  abort 'Pinned Android Package requires an isolated CI signing runner' unless ENV.fetch('ANDROID_PACKAGE_SOURCE_SHA', '').empty?
  puts "signer=#{labels.to_json}"
  puts 'signer_name='
else
  abort 'Android signer must have a distinct dedicated runner name' unless signer.match?(/\A[a-z0-9][a-z0-9-]{0,63}\z/) && signer != name
  handoff = ENV.fetch('AEGIS_ANDROID_HANDOFF_ROOT', '')
  abort 'Android signer needs a physical shared CI handoff path' unless handoff.match?(%r{\A/Volumes/CI/[a-zA-Z0-9_-]+\z})
  bundletool = ENV.fetch('AEGIS_ANDROID_SIGNER_BUNDLETOOL_SHA256', '')
  abort 'Android signer requires an exact bundletool SHA-256' unless bundletool.match?(/\A[0-9a-f]{64}\z/)
  signer_labels = %W[self-hosted macOS ARM64 aegis-android-signer aegis-android-signer-host-#{signer}]
  puts "signer=#{signer_labels.to_json}"
  puts "signer_name=#{signer}"
end
