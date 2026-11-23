// Runs before every unit test file. The tests never see the machine's provider credentials, so no test can
// reach a real provider, even when the code under test picks a model the wrong way. The end-to-end launcher
// (e2e/helpers.ts) hides the same variables from the app.
const CREDENTIAL = /API_KEY|_TOKEN|_SECRET|ACCESS_KEY|^AWS_|^AZURE_|^GOOGLE_|^ANTHROPIC_|^OPENAI_/i;

for (const name of Object.keys(process.env)) {
	if (CREDENTIAL.test(name)) delete process.env[name];
}
