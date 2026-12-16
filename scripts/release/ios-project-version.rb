require_relative '../../fastlane/lib/release'

begin
  if ARGV.length == 1
    version, build = AegisRelease::Request.native_identity(ARGV.first)
    AegisRelease.require!(/\A\d+\.\d+(?:\.\d+)?\z/.match?(version) && /\A[1-9]\d{0,9}\z/.match?(build),
                          'Invalid identity in apps/ios/project.yml')
    puts "#{version} #{build}"
  elsif ARGV.length == 3
    AegisRelease::Request.require_native_identity!(*ARGV)
  else
    abort 'Usage: ruby ios-project-version.rb SOURCE [VERSION BUILD]'
  end
rescue AegisRelease::Error, SystemCallError => error
  abort error.message
end
