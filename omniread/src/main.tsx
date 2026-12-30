// Polyfills for older Android WebViews (Chromium < 119) required by pdfjs-dist v4+
if (typeof (Promise as unknown as { withResolvers?: unknown }).withResolvers !== "function") {
  (Promise as unknown as { withResolvers: <T>() => { promise: Promise<T>; resolve: (v: T | PromiseLike<T>) => void; reject: (r?: unknown) => void } }).withResolvers = function <T>() {
    let resolve!: (v: T | PromiseLike<T>) => void;
    let reject!: (r?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
}
if (typeof (Object as unknown as { hasOwn?: unknown }).hasOwn !== "function") {
  (Object as unknown as { hasOwn: (o: object, k: PropertyKey) => boolean }).hasOwn = (o, k) =>
    Object.prototype.hasOwnProperty.call(o, k);
}
if (typeof (URL as unknown as { parse?: unknown }).parse !== "function") {
  (URL as unknown as { parse: (u: string, b?: string) => URL | null }).parse = (u, b) => {
    try { return new URL(u, b); } catch { return null; }
  };
}

import React from "react";
import ReactDOM from "react-dom/client";
import "./styles/tokens.css";
import App from "./App";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
