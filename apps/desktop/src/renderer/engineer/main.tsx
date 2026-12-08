import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { EngineerPage } from "./EngineerPage";
import { pageToken } from "./client";
import "./engineer.css";

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <EngineerPage token={pageToken(document)} />
    </StrictMode>,
  );
}
