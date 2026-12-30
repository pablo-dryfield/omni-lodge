import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync, execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const workflowPath = new URL('../../.github/workflows/release.yml', import.meta.url);
const workflow = fs.readFileSync(workflowPath, 'utf8');

test('CI keeps full validation when a force-push predecessor is unavailable', () => {
  const ci = fs.readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const scope = ci.match(/- name: Decide validation scope[\s\S]+?        run: \|\n([\s\S]+?)\n  backend:/)?.[1]
    .split('\n').map(line => line.replace(/^          /, '')).join('\n');
  assert.ok(scope, 'The actual CI scope step must be tested.');
  const parent = fs.realpathSync(os.tmpdir());
  const directory = fs.mkdtempSync(path.join(parent, 'omnilodge-ci-scope-'));
  const emptyConfig = path.join(directory, 'empty.gitconfig');
  fs.writeFileSync(emptyConfig, '');
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: emptyConfig,
    GIT_AUTHOR_NAME: 'Synthetic CI', GIT_AUTHOR_EMAIL: 'synthetic@example.invalid',
    GIT_COMMITTER_NAME: 'Synthetic CI', GIT_COMMITTER_EMAIL: 'synthetic@example.invalid' };
  const git = (...args) => execFileSync('git', args, { cwd: directory, env, encoding: 'utf8', windowsHide: true }).trim();
  try {
    git('init', '-q');
    fs.writeFileSync(path.join(directory, 'application.js'), 'export const value = 1;\n');
    git('add', 'application.js'); git('-c', 'commit.gpgSign=false', 'commit', '-qm', 'Initial source');
    const first = git('rev-parse', 'HEAD');
    fs.mkdirSync(path.join(directory, 'docs')); fs.writeFileSync(path.join(directory, 'docs', 'note.md'), 'Documentation\n');
    git('add', 'docs/note.md'); git('-c', 'commit.gpgSign=false', 'commit', '-qm', 'Documentation');
    const documentation = git('rev-parse', 'HEAD');
    fs.writeFileSync(path.join(directory, 'application.js'), 'export const value = 2;\n');
    git('add', 'application.js'); git('-c', 'commit.gpgSign=false', 'commit', '-qm', 'Source change');
    const source = git('rev-parse', 'HEAD');
    const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash';
    for (const [before, after, required] of [[first, documentation, false], [documentation, source, true], ['f'.repeat(40), documentation, true]]) {
      const output = path.join(directory, 'scope-output'); fs.writeFileSync(output, '');
      const result = spawnSync(bash, ['--noprofile', '--norc', '-c', scope], { cwd: directory, env: { ...env,
        EVENT_NAME: 'push', PUSH_BEFORE_SHA: before, PUSH_AFTER_SHA: after, GITHUB_OUTPUT: output }, encoding: 'utf8', windowsHide: true });
      assert.ifError(result.error); assert.equal(result.status, 0, result.stderr);
      assert.match(fs.readFileSync(output, 'utf8'), new RegExp(`run_full_ci=${required}`));
    }
  } finally {
    const resolved = fs.realpathSync(directory);
    assert.equal(path.dirname(resolved), parent); assert.ok(path.basename(resolved).startsWith('omnilodge-ci-scope-'));
    fs.rmSync(resolved, { recursive: true, force: true });
  }
});

const packageJobStart = workflow.indexOf('\n  package:');
const packageJob = packageJobStart === -1 ? '' : workflow.slice(packageJobStart);
const deployWorkflow = fs.readFileSync(
  new URL('../../.github/workflows/deploy-production.yml', import.meta.url),
  'utf8',
).replace(/\r\n/g, '\n');
const submitJobStart = deployWorkflow.indexOf('\n  submit_request:');
const prepareJob = deployWorkflow.slice(0, submitJobStart);
const submitJob = deployWorkflow.slice(submitJobStart);

const systemWorkflow = fs.readFileSync(
  new URL('../../.github/workflows/system-management-validation.yml', import.meta.url),
  'utf8',
).replace(/\r\n/g, '\n');
const dependencyStep = systemWorkflow.match(/- name: Ensure isolated runtime OS dependencies\n        run: \|\n([\s\S]+?)      - name:/)?.[1]
  .split('\n').map((line) => line.replace(/^          /, '')).join('\n');

function runDependencyStep({ ssh = true, psql = true, installFails = false, installsTools = true } = {}) {
  assert.ok(dependencyStep, 'OS dependency setup must remain a distinct, required step');
  const mock = `
    ssh_ready=${ssh ? 1 : 0}
    psql_ready=${psql ? 1 : 0}
    test() {
      if [[ "$1" == -x && ( "$2" == /usr/sbin/sshd || "$2" == /usr/lib/openssh/sftp-server ) ]]; then
        [[ "$ssh_ready" == 1 ]]
      else
        builtin test "$@"
      fi
    }
    psql() { [[ "$psql_ready" == 1 ]]; }
    sudo() {
      printf '%s\\n' "$*"
      if [[ "$1" == apt-get && " $* " == *" install "* ]]; then
        ${installFails ? 'return 17' : installsTools ? 'ssh_ready=1; psql_ready=1' : ':'}
      fi
    }
  `;
  const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash';
  const result = spawnSync(bash, ['--noprofile', '--norc', '-c', `${mock}\n${dependencyStep}`], { encoding: 'utf8' });
  assert.ifError(result.error);
  return result;
}

test('isolated runtime uses installed tools without a redundant apt dependency', () => {
  const result = runDependencyStep();
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /apt-get/);
  assert.match(result.stdout, /systemctl start ssh/);
});

test('isolated runtime installs only missing OS tools and verifies them', () => {
  for (const missing of [ { ssh: false }, { psql: false }, { ssh: false, psql: false } ]) {
    const result = runDependencyStep(missing);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /apt-get -o Acquire::Retries=3 update -qq/);
    assert.match(result.stdout, /apt-get -o Acquire::Retries=3 install --yes --no-install-recommends/);
    assert.equal(result.stdout.includes('openssh-server'), missing.ssh === false);
    assert.equal(result.stdout.includes('postgresql-client-16'), missing.psql === false);
    assert.match(result.stdout, /systemctl start ssh/);
  }
});

test('missing tools and failed package installation stop the required runtime gate', () => {
  for (const failure of [ { installFails: true }, { installsTools: false } ]) {
    const result = runDependencyStep({ ssh: false, psql: false, ...failure });
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(result.stdout, /systemctl start ssh/);
  }
  assert.match(systemWorkflow, /SYSTEM_MANAGEMENT_LINUX_TEST_REQUIRED=true/);
  assert.match(systemWorkflow, /--test management-server\/test\/postgres\.integration\.ts/);
  assert.match(systemWorkflow, /--test management-server\/test\/linux\.integration\.ts/);
  assert.doesNotMatch(systemWorkflow, /continue-on-error|\|\| true/);
});

test('production-mode migration builds retain TypeScript build dependencies', () => {
  for (const name of ['release.yml', 'ci.yml']) {
    const source = fs.readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const start = source.indexOf('\n  migrations:');
    assert.ok(start > -1, `${name} has its migration gate`);
    const migration = source.slice(start + 1).split(/\n  [a-z_]+:/)[0];
    assert.match(migration, /NODE_ENV: production/);
    assert.match(migration, /name: Install backend dependencies\n(?:\s*#[^\n]*\n)*\s*run: npm ci --include=dev\n/);
    assert.match(migration, /npm run build:prod/);
  }
});

test('production queues carry trusted release inputs, never an expiring host request', () => {
  assert.ok(submitJobStart > -1);
  assert.match(prepareJob, /node scripts\/deploy\/github-release-evidence\.mjs/);
  assert.match(prepareJob, /gh api "repos\/\$GITHUB_REPOSITORY\/actions\/artifacts\/\$ARTIFACT_ID\/zip"/);
  assert.match(prepareJob, /steps\.request\.outputs\.evidence_path/);
  assert.match(prepareJob, /steps\.request\.outputs\.artifact_zip_path/);
  assert.doesNotMatch(prepareJob, /create-host-v2-request\.mjs|requested_at_utc|randomUUID|host-v2-request\.bin/);
  assert.match(submitJob, /environment: production/);
});

test('production creates a fresh host identity after SSH setup and immediately before submission', () => {
  const sshSetup = submitJob.indexOf('- name: Prepare pinned SSH transport');
  const createAndSubmit = submitJob.indexOf('- name: Create and submit fresh host request');
  const poll = submitJob.indexOf('- name: Poll host request status');
  assert.ok(sshSetup > -1 && sshSetup < createAndSubmit && createAndSubmit < poll);
  const step = submitJob.slice(createAndSubmit, poll);
  const timestamp = step.indexOf('requested_at_utc="$(date -u');
  const create = step.indexOf('node scripts/deploy/create-host-v2-request.mjs');
  const submit = step.indexOf('node scripts/deploy/submit-host-v2-request.mjs');
  assert.ok(timestamp > -1 && timestamp < create && create < submit);
  assert.match(step, /randomUUID\(\)/);
  assert.match(step, /set -euo pipefail/);
  assert.match(step, /--artifact-zip "\$REQUEST_DIR\/github-artifact\.zip"/);
  assert.match(step, /--evidence-json "\$REQUEST_DIR\/release-evidence\.json"/);
  assert.match(step, /--request-id "\$request_id"/);
  assert.match(step, /--requested-at-utc "\$requested_at_utc"/);
  assert.match(step, /OPERATION: \$\{\{ needs\.prepare_request\.outputs\.operation \}\}/);
  assert.match(step, /TRIGGER: \$\{\{ needs\.prepare_request\.outputs\.trigger \}\}/);
  // Submission must stay in the same run block: no new queue/approval boundary.
  assert.doesNotMatch(step.slice(create, submit), /\n      - name:|\n    runs-on:|\n    environment:/);
});

test('production retains the actual submitted identity and host rejection response as audit evidence', () => {
  const upload = submitJob.slice(submitJob.indexOf('- name: Upload host response evidence'));
  assert.match(upload, /if: always\(\)/);
  for (const filename of ['host-v2-request-identity.json', 'host-v2-request-result.json', 'host-v2-submit-result.json']) {
    assert.ok(upload.includes(`/production-deploy-request/${filename}`), `${filename} must be retained`);
  }
  assert.match(upload, /retention-days: 3/);
});

test('release package job keeps artifact provenance attestation enabled when GitHub supports it', () => {
  assert.notEqual(packageJobStart, -1, 'Release workflow must contain the package job');

  assert.match(
    packageJob,
    /\n    permissions:\n(?:      [a-z-]+: (?:read|write)\n)+    steps:\n/,
    'Package job must declare explicit scoped permissions',
  );
  for (const permission of [
    'actions: read',
    'attestations: write',
    'contents: read',
    'id-token: write',
  ]) {
    assert.match(packageJob, new RegExp(`\\n      ${permission}\\n`), `Missing package permission: ${permission}`);
  }

  const attestStepIndex = packageJob.indexOf('- name: Attest immutable release artifact provenance');
  const uploadStepIndex = packageJob.indexOf('- name: Upload immutable release artifact');
  assert.ok(attestStepIndex > -1, 'Release workflow must attest the final release artifact');
  assert.ok(uploadStepIndex > -1, 'Release workflow must upload the final release artifact');
  assert.ok(attestStepIndex < uploadStepIndex, 'Release artifact must be attested before upload');

  assert.match(
    packageJob,
    /\n      - name: Attest immutable release artifact provenance\n        if: \$\{\{ !github\.event\.repository\.private \}\}\n/,
    'Stored GitHub attestations must be skipped only for private repositories that do not support them',
  );
  assert.match(
    packageJob,
    /uses: actions\/attest-build-provenance@4d101475d8b20a2381f78447822ac1eab6504dd8/,
    'Attestation action must stay pinned to the reviewed v4.2.2 commit',
  );
  assert.match(
    packageJob,
    /\n          subject-path: \|\n            \$\{\{ runner\.temp \}\}\/omnilodge-release\/\$\{\{ needs\.metadata\.outputs\.release_id \}\}\.tar\.gz\n            \$\{\{ runner\.temp \}\}\/omnilodge-release\/\$\{\{ needs\.metadata\.outputs\.release_id \}\}\.tar\.gz\.sha256\n/,
    'Attestation must cover the immutable release tarball and its detached checksum',
  );
  assert.match(
    packageJob,
    /\n      - name: Report private repository attestation skip\n        if: \$\{\{ github\.event\.repository\.private \}\}\n/,
    'Private repositories must report why stored provenance attestation was skipped',
  );
});
