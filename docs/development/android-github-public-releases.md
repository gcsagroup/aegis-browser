# Aegis Android GitHub public releases

This workflow publishes GitHub tags and Releases from an already uploaded Android Release package. It does not build a new App Bundle. The Admin-gated `Android Delivery · Bot` controller is the entry point.

## Upstream promotion, then live testing

Ship the Android delivery and GitHub public-release implementation through a fork branch PR into `gcsagroup/aegis-browser` `main`. Credential-free contracts and the Android matrices under `scripts/release/test_android*.py` / `scripts/ci/tests/android-*.test.mjs` must stay green on that PR. Privileged Play upload, candidate Draft, and public GitHub release remain fail-closed on canonical `gcsagroup/aegis-browser` / `1348409663` and current `main`. Do not enable `AEGIS_ANDROID_RELEASE_ENABLED` or `AEGIS_ANDROID_GITHUB_RELEASE_ENABLED` until the gates below exist after merge; live package, signing, and channel uploads are exercised on upstream after that merge.

## Pin a Package-only candidate

In the upstream **Android Delivery · Simple → Package** form, a repository Admin can enter the full SHA of the current protected `main` as **Expected source SHA**. Dispatch and admission must both select that SHA. The requested version and build must match the committed metadata. Admission binds the source tree, first workflow attempt, operator and exact quality and secret-scanning runs.

Signing and recording can proceed after a normal fast-forward as long as the admitted source is still an ancestor of protected `main`, the original checks and Admin authorization are valid, and admission is younger than 96 hours. To revoke the candidate, add its full SHA to the [revocation list](../../scripts/ci/android-package-revocations.json) on `main`. The new build must exceed the builds recorded for this app. Confirm Play occupancy separately before upload.

## Operations

In **Actions → Android Delivery · Bot**, choose:

- **Preview GitHub release** with product **Release** to run a read-only preview of the prerelease.
- **Publish prerelease** with product **Release** to create the public tag and a GitHub prerelease. It does not become Latest, and it does not wait for the production Environment.
- **Promote to stable** with product **Release**, after review, to mark that same release official. The Admin who starts the controller may approve the exact promotion plan. Alpha and Beta packages are not published.

Each operation first runs **Release Wait**, a read-only Play `generatedApks` query. Publication is allowed only for a recent `VALID` versionCode whose sealed Release package, Play draft records, and status evidence match current `main`. There is no preview-only Android coordinate. The producer must be current `main`.

The public tag is `android/<version>-release.<versionCode>`, for example `android/7.2.0.339-release.2007000339`. The first publication sets `prerelease=true` and `make_latest=false`. Promotion keeps that tag and changes the same GitHub Release to `prerelease=false` with `make_latest=false`. The stable preview shows the exact GitHub Release ID and binds it into the approval plan digest. The publisher resolves the public release again when it recomputes the plan and rereads the approved ID immediately before updating. It verifies the public prerelease, tag and asset inventory. A replacement on the same tag requires a fresh preview and approval even when all assets match. The repository-wide Latest entry is reserved for desktop updates. The approval plan digest binds the source commit/tree, package, upload and status runs, both Actions artifact IDs and ZIP SHA-256 digests, the Play build identity, and the public asset hashes. A replaced artifact requires a new preview and promotion approval even when its public contents match. The release identity digest binds the immutable package, upload run, source and public asset hashes, and stays the same across promotion. The stable approval alone includes the GitHub Release ID.

Only the signed AAB, the native symbols zip, an allowlisted public `android-manifest.json`, and its SHA-256 file are published. The public manifest omits the upload certificate and the signature file. The sealed package keeps that evidence. Compilation builds `chrome_public_bundle` from the verified Chromium and V8 trees in a fresh run-specific output directory. Release enables native symbols and packages libraries from that directory's `lib.unstripped`. The signing job checks the base manifest, signs with the pinned upload key and uploads the sealed artifact.

The `delivery / record` job downloads the artifact from the exact successful first-attempt package job. It rechecks the archive and AAB hashes, the source and producer, the signed base manifest and the pinned upload certificate. It then writes and reads back the immutable receipt. It tries to retire that run's output only after recording the verified receipt. A failure to register or prove ownership retains the output. The workflow reports an output retirement failure as a warning.

For a Package-only run whose signing and artifact upload succeeded, use **Re-run failed jobs** to recover a failed `delivery / record` job. Download and verification use the original attempt and artifact. If the receipt was already written, the job verifies the exact existing record and emits it again. The original operator, the rerunner and any pinned source admission must still pass their checks. An expired artifact or a mismatched record requires reconciliation.

Full delivery imports and retains the exact package archive before contacting Play. It verifies the recorded run, job, artifact digest and source tree against the admitted main commit. The producer checks the sealed ZIP and its members against the import size limits before reserving a versionCode. Copy the package receipt from the successful `delivery / record` job to start a separate Upload. The receipt remains usable if a later job failed before a Play upload intent was recorded. For **distribute** or **submit**, copy the receipt from a successful upload run. Both stages verify the immutable Play draft result and the successful store job for that run. The workflow rechecks current main before writing to a Play edit. Public Release verification supports packaging and upload in separate runs. Candidate Draft and public prerelease staging both verify the tag and live draft before each asset write. Candidate Draft then downloads and hashes the complete asset inventory.

Every new package requires an unoccupied application versionCode. The versionCode-based records use the `android-delivery-v2/` namespace and require the original `android-delivery/` namespace to be empty. If legacy records exist, reconcile those reservations before enabling the new workflow.

Simple **Package and upload** for Release sends the AAB to the Play `internal` track as a `draft`. It does not roll out production. Alpha stays on `internal`. Beta may use `internal` or `beta`. Production `completed` is only the explicit Full **submit** stage, and only after Play already reports `VALID`.

## Required repository configuration

The workflows stay disabled unless `AEGIS_ANDROID_RELEASE_ENABLED` and, for GitHub publication, `AEGIS_ANDROID_GITHUB_RELEASE_ENABLED` are exactly `true`. Do not enable them until the gates below exist on `gcsagroup/aegis-browser`. This source change does not create a ruleset, Environment, variable, tag, or Release, and it does not publish anything.

1. Create an active tag ruleset from [`.github/android-public-release-tag-ruleset.json`](../../.github/android-public-release-tag-ruleset.json). Keep Admin as the only bypass. Protect tag update and deletion. Leave tag creation unrestricted so the job-scoped Actions token can create a new tag. The ruleset include is `refs/tags/android/*` and does not cover `candidate/android/*`.
2. Create the `aegis-android-github-production` Environment. Require one or more named User reviewers, leave **Prevent self-review** off so the initiating Admin can approve, disable **Allow administrators to bypass configured protection rules**, and restrict deployment to protected branches. Prerelease publication does not enter this Environment.
3. Set `AEGIS_ANDROID_GITHUB_RELEASE_ADMIN_IDS` to the comma-separated numeric IDs of the promotion reviewers. Each current Environment reviewer and the approver must remain a current repository Admin and be in that list. The initiating Admin may be that approver.
4. Set `AEGIS_ANDROID_DELIVERY_BOT` to the pinned App `{actorId, appId, slug}`, `AEGIS_ANDROID_BOT_INSTALLATION_ID`, and the `AEGIS_ANDROID_BOT_PRIVATE_KEY` secret. The installation token is limited to Actions write and contents read. Create the `aegis-android-bot` Environment for the controller. Do not widen the GitHub App beyond dispatch.
5. Keep the existing Play environments: `aegis-release-android` for packaging, `aegis-play` for draft upload and status, `aegis-android-distribute`, `aegis-android-submit`, and `aegis-android-draft` for a candidate-tag draft. Runners stay off until `AEGIS_ANDROID_RELEASE_RUNNERS_READY` is exactly `true`.
6. Set `AEGIS_ANDROID_RELEASE_RUNNER_NAME` to the dedicated build runner's registered name. Assign `aegis-android-host-<runner-name>` to that runner alongside its existing architecture labels. Use lowercase letters, digits, and hyphens, starting with a letter or digit.

### Dedicated CI signer

An explicit **Expected source SHA** requires a dedicated Apple Silicon macOS signing runner. Run its service under the standard CI account `aegis-android-sign`, with a physical, mode-0700 home at `/Users/aegis-android-sign`. Keep the runner installation, workspace, Java, Node, Python, GitHub CLI, and other non-system tools in that account's home. Verify that the compiler VM cannot see the account directories through any writable mount.

1. Register the signer to this repository with the labels `aegis-android-signer` and `aegis-android-signer-host-<runner-name>`. Set `AEGIS_ANDROID_SIGNER_RUNNER_NAME` to its registered name. The compile and package runner IDs must differ.
2. Set `AEGIS_ANDROID_HANDOFF_ROOT` to a dedicated physical directory directly under `/Volumes/CI`, visible at the same path in the Linux guest and on macOS. Give the builder write access and the signer read and traverse access, using a dedicated group and inherited group ownership. Confirm that a file the actual Linux runner writes at mode 0640 can be read by the signer. Only the per-run unsigned bundle and applicable symbols go through that directory.
3. Install a trusted bundletool JAR at `/Users/aegis-android-sign/tools/bundletool.jar`. Set `AEGIS_ANDROID_SIGNER_BUNDLETOOL_SHA256` to its verified SHA-256. The signer and receipt job use the private copy.
4. Place the existing upload keystore in the signer's private home with mode 0600 and set `AEGIS_ANDROID_KEYSTORE` to that location. Keep the key passwords in `aegis-release-android` and preserve the approved certificate fingerprint. Confirm the signer can use the upload key and retire any live keystore copy readable by the compiler before isolated acceptance.

The job copies each bounded handoff file into its private workspace and verifies its digest before using the key. The signed manifest records both runner IDs, the Chromium and V8 trees, and the unsigned input digests. The compiler runner retires the build and handoff directories after the receipt is recorded.

The promotion approval job uses the protected Environment and has no repository write token. The publisher enters the queue `android-public-release-<repository>` only after that job succeeds. Prerelease publication skips the approval job and enters the same queue. The Environment approval comment must be exactly `publish <plan SHA-256>` from the promotion preview summary. The plan is recomputed after approval and must have the same digest.

## Safety and recovery

The release workflow accepts only first-attempt App dispatches on canonical `main`. A preview does not use the publication queue. The controller records the child run ID and exact inputs in `android-github-release-dispatch-<run>-1`, and the child checks that receipt before proceeding. The prerelease job verifies the package artifact, manifest, Play draft intent and result, fresh Release Wait, and tag ruleset before creating the annotated tag and public prerelease. Promotion verifies those same bytes and the deployment approval, then clears the prerelease flag while keeping the Android release off Latest. It does not create a second tag.

Assets upload to a draft. The publisher re-reads every asset digest before making the release public. An existing tag or release is reused only when its annotation, identity digest, metadata, and SHA-256 match. If a GitHub or Play mutation response is ambiguous, retain the run URL and reconcile by readback before starting another mutation.

Android delivery reads the three-component `versionName` and independent `versionCode` from `apps/browser/args/android-delivery-version.json`. The current test coordinate is `0.8.0` / `1`. The code must be between 1 and 2100000000 and must satisfy Play upgrade ordering for the application. Historical four-component receipts remain valid when their code ends in the fourth component.

In Full mode, `distribute` reads the test track before writing. With a valid `userFraction`, the workflow keeps the existing completed releases and stages only the uploaded version. Omitting `userFraction` completes the rollout and retains the existing version codes in the completed release. Reconcile unrelated drafts or rollouts before writing.
