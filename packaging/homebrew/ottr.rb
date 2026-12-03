cask "ottr" do
  arch arm: "aarch64", intel: "x64"

  version :latest
  sha256 :no_check

  url "https://github.com/SimonDosda/ottr/releases/latest/download/OTTR_#{arch}.app.tar.gz"
  name "OTTR"
  desc "Postgres client that joins your tables for you"
  homepage "https://simondosda.github.io/ottr/"

  depends_on :macos

  app "OTTR.app"

  # OTTR is signed ad hoc, not notarized: without this, Gatekeeper refuses to open it.
  postflight_steps do
    run "/usr/bin/xattr", args: ["-dr", "com.apple.quarantine", "{{appdir}}/OTTR.app"]
  end

  zap trash: [
    "~/Library/Application Support/dev.ottr.app",
    "~/Library/Caches/dev.ottr.app",
    "~/Library/WebKit/dev.ottr.app",
  ]
end
