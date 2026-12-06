// Renderer entry: bundled fonts, styles, and the app.
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/noto-sans-sc";
import "./styles/tokens.css";
import "./styles/ui.css";
import "./styles/shell.css";
import "./styles/session.css";
import "./styles/transcript.css";
import "./styles/controls.css";
import "./styles/lists.css";
import "./styles/settings.css";
import "./styles/models.css";
import "./styles/decisions.css";
import "./styles/panel.css";
import "./styles/changes.css";
import "./styles/design.css";
import "./styles/files.css";
import "./styles/tools.css";
import "./styles/support.css";
import "./styles/todos.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element.");
createRoot(root).render(
	<StrictMode>
		<App />
	</StrictMode>,
);
