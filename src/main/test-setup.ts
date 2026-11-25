// Runs before every unit test file. The tests never see the machine's provider credentials, so no test can
// reach a real provider, even when the code under test picks a model the wrong way. The end-to-end launcher
// (e2e/helpers.ts) hides the same variables from the app.
const CREDENTIAL = /API_KEY|_TOKEN|_SECRET|ACCESS_KEY|^AWS_|^AZURE_|^GOOGLE_|^ANTHROPIC_|^OPENAI_/i;
// Nor the git settings of the shell that runs them: VS Code sets `GIT_CONFIG_PARAMETERS`, and with its
// `safe.bareRepository=explicit` git refuses the bare repositories the tests push to.
const GIT_SETTING = /^GIT_CONFIG_(PARAMETERS|COUNT|KEY_|VALUE_)/;

for (const name of Object.keys(process.env)) {
	if (CREDENTIAL.test(name) || GIT_SETTING.test(name)) delete process.env[name];
}
