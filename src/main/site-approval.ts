// Which pages Diffra's browser tools may open without asking: pages on this machine (localhost, the loopback
// addresses, `*.localhost`), where the session's dev servers run, never ask; any other site asks once per page
// until the user allows it always for the workspace. A site is a host without a leading `www.`, and allowing it
// allows its subdomains too ("Always for github.com" covers api.github.com).

/** Whether a page is on this machine. */
export function isLocalPage(url: URL): boolean {
	const host = url.hostname.toLowerCase();
	return host === "localhost" || host.endsWith(".localhost") || host === "[::1]" || /^127(\.\d{1,3}){3}$/.test(host);
}

/** The site "Always" allows for a page: its host without a leading `www.`. */
export function siteOf(url: URL): string {
	return url.hostname.toLowerCase().replace(/^www\./, "");
}

/** Whether opening `url` asks the user, given the sites the workspace allows always. */
export function needsApproval(url: URL, allowed: readonly string[]): boolean {
	if (isLocalPage(url)) return false;
	const host = url.hostname.toLowerCase();
	return !allowed.some((site) => host === site || host.endsWith(`.${site}`));
}

/**
 * A web address as the address bar or Diffra gives it, as a URL: `http://` or `https://` kept, a local address
 * without a scheme gets `http://`, any other gets `https://`; other schemes (file, javascript) are refused.
 */
export function webAddress(address: string): URL {
	const text = address.trim();
	const schemed = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
	let url: URL;
	try {
		url = new URL(schemed ? text : `http://${text}`);
	} catch {
		throw new Error(`"${text}" is not a web address.`);
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") {
		throw new Error(`Only http and https pages open in the browser, not ${url.protocol}`);
	}
	if (!schemed && !isLocalPage(url)) url.protocol = "https:";
	return url;
}
