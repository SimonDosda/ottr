import React from "react";
import ReactDOM from "react-dom/client";
import type { SelectedTable } from "../../src/stores/explorer";
import { connectToTabs, Sidebar } from "./Sidebar";
import { connectToSidebar, TableTab } from "./TableTab";
import "../../src/index.css";

/** A table tab gets its table from the extension, in an attribute of the root element. */
const { ottrTable } = document.documentElement.dataset;
const table = ottrTable ? (JSON.parse(ottrTable) as SelectedTable) : null;

if (table) connectToSidebar(table);
else connectToTabs();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>{table ? <TableTab /> : <Sidebar />}</React.StrictMode>,
);
