// Copy buttons next to install commands.
for (const box of document.querySelectorAll(".cmd[data-copy]")) {
	const button = box.querySelector(".copy");
	button.addEventListener("click", async () => {
		try {
			await navigator.clipboard.writeText(box.dataset.copy);
			button.textContent = button.dataset.done;
		} catch {
			// Clipboard access can be refused (insecure context, permissions); select the text instead.
			getSelection().selectAllChildren(box.querySelector("code"));
		}
		setTimeout(() => {
			button.textContent = button.dataset.label;
		}, 1600);
	});
}
