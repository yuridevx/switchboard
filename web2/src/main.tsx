import "@fontsource-variable/golos-text/index.css";
import "@fontsource-variable/sofia-sans-semi-condensed/index.css";
import "./styles.css";
import { createRoot } from "react-dom/client";
import { connect } from "./api.ts";
import { App } from "./App.tsx";

await connect();
createRoot(document.getElementById("root")!).render(<App />);
