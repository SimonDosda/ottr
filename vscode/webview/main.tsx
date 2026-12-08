import React from "react";
import ReactDOM from "react-dom/client";
import type { SelectedTable } from "../../src/stores/explorer";
import { connectToTabs, Sidebar } from "./Sidebar";
import { SandboxTab } from "./SandboxTab";
import { connectToSidebar, TableTab } from "./TableTab";
import "../../src/index.css";

/**
 * A table tab gets its table from the extension, and a sandbox tab its connection, in an
 * attribute of the root element.
 */
const { ottrTable, ottrSandbox } = document.documentElement.dataset;
const table = ottrTable ? (JSON.parse(ottrTable) as SelectedTable) : null;

if (table) connectToSidebar(table);
else if (!ottrSandbox) connectToTabs();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {table ? <TableTab /> : ottrSandbox ? <SandboxTab connectionId={ottrSandbox} /> : <Sidebar />}
  </React.StrictMode>,
);
