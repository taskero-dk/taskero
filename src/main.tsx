import { render } from "preact";
import { App } from "./App.tsx";
import { webBundleBridge } from "./bridge/web-bundle-bridge.ts";
import "./styles/app.css";

const root = document.getElementById("app");
if (root) {
  render(<App />, root);
  queueMicrotask(() => {
    void webBundleBridge.confirmWebBundleBoot();
  });
}
