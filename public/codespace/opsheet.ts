import { S } from "../core/state.js";
import { openDiff } from "../panels/diff.js";
import { designTrace, folderColor, folderOf } from "../core/rules.js";
import { isChanged, operationFiles } from "./designconst.js";
import { D, Gold, Hooks, Spot, cssColor, el, listBody, phoneQuery } from "./designstate.js";
import { clearHovered, setHovered } from "./choice.js";
import { addLeader, foldControl, head, hops, openFile, section, setChosenStep } from "./sheet.js";
import { setActive, stepBack } from "./nav.js";

function folderLabel(folder: string): string
{
  return folder === "" ? "(root)" : folder + "/";
}

function whereOf(paths: string[]): string
{
  const folders = [...new Set(paths.map(folderOf))];
  if (folders.length === 0) return "";
  if (folders.length === 1) return folderLabel(folders[0]);
  return folders.map((folder) => folder.split("/").pop() || "(root)").join(" + ");
}

// An operation reads as a sheet: what it takes in and puts out, the folders it spans, then one card per step.
export function renderOperation(spot: Spot): void
{
  const op = S.DESIGN.operations[spot.name];
  const known = (paths: readonly string[]): string[] => paths.filter((path) => S.fileRecords.has(path));
  const sheet = el("div", "", "op-sheet");
  const top = el("div", "", "op-head");
  const back = el("button", "←", "op-back");
  back.type = "button";
  back.title = "Back to the map";
  back.setAttribute("aria-label", "Back to the map");
  back.addEventListener("click", () => stepBack());
  top.append(back, el("h2", spot.name, "op-title"));
  if (phoneQuery.matches) top.appendChild(foldControl());
  sheet.appendChild(top);

  const files = known(operationFiles(spot.name));
  const folders = [...new Set(files.map(folderOf))];
  const sub = [spot.subsystem, files.length + (files.length === 1 ? " file" : " files"), folders.length + (folders.length === 1 ? " folder zone" : " folder zones")].filter((part) => part !== null);
  sheet.appendChild(el("div", sub.join(" · "), "op-sub"));

  if (op && (op.reads.length > 0 || op.writes.length > 0))
  {
    const io = el("div", "", "op-io");
    for (const [kind, names] of [["reads", op.reads], ["writes", op.writes]] as const)
      for (const name of names)
      {
        const chip = el("span", "", "io-chip " + kind);
        chip.append(el("b", kind === "reads" ? "READS" : "WRITES"), document.createTextNode(" " + name));
        chip.addEventListener("click", () => setActive({ kind: "datum", name }));
        chip.addEventListener("pointerenter", () => setHovered({ kind: "datum", name }));
        chip.addEventListener("pointerleave", () => clearHovered("datum", name));
        io.appendChild(chip);
      }
    sheet.appendChild(io);
  }

  if (folders.length > 0)
  {
    const zones = el("div", "", "op-zones");
    zones.appendChild(el("span", "ZONES", "zones-label"));
    for (const folder of folders)
    {
      const chip = el("span", "", "zone-chip");
      const dot = el("i", "", "dot");
      dot.style.setProperty("--c", folderColor(folder + "/x"));
      chip.title = folder;
      chip.append(dot, el("span", folderLabel(folder), "zone-name"));
      zones.appendChild(chip);
    }
    sheet.appendChild(zones);
  }

  const steps = op && op.steps.length > 0 ? op.steps.map((step) => ({ text: step.text, files: known(step.files) })) : [{ text: "Files", files }];
  const stepList = el("ol", "", "op-steps");
  steps.forEach((entry, index) =>
  {
    const row = el("li", "", "op-step");
    const on = D.hover.chosenStep === index;
    const changed = entry.files.filter(isChanged);
    row.classList.toggle("on", on);
    row.classList.toggle("changed", changed.length > 0);
    row.appendChild(el("span", index + 1 + ".", "n"));
    row.appendChild(el("span", entry.text, "text"));
    const where = whereOf(entry.files);
    const whereText = where + (changed.length > 0 ? " · " + changed.length + " changed" : "");
    const whereEl = el("span", whereText, "where");
    whereEl.title = whereText;
    row.appendChild(whereEl);
    if (on)
    {
      const pills = el("div", "", "step-files");
      for (const path of entry.files)
      {
        const pill = el("button", path.split("/").pop() ?? path, "file-pill");
        pill.type = "button";
        pill.title = path + (S.FILE_SUMMARIES.get(path) ? "\n" + S.FILE_SUMMARIES.get(path) : "");
        pill.addEventListener("click", (event) => { event.stopPropagation(); openFile(path); });
        pills.appendChild(pill);
        addLeader(pill, path, "#3fe0ff");
        if (isChanged(path))
        {
          const mini = el("button", "diff", "diff-btn mini");
          mini.type = "button";
          mini.title = "Show the change in " + path;
          mini.addEventListener("click", (event) => { event.stopPropagation(); openDiff([path]); });
          pills.appendChild(mini);
        }
      }
      if (changed.length > 0)
      {
        const diff = el("button", "Diff · " + changed.length + (changed.length === 1 ? " file" : " files"), "diff-btn");
        diff.type = "button";
        diff.title = "Show what changed in this step's files since the last commit";
        diff.addEventListener("click", (event) => { event.stopPropagation(); openDiff(changed); });
        pills.appendChild(diff);
      }
      row.appendChild(pills);
    }
    row.addEventListener("click", () => setChosenStep(on ? null : index));
    row.addEventListener("pointerenter", () => { D.hover.hoverStep = index; D.open.projection?.highlight(index); });
    row.addEventListener("pointerleave", () => { D.hover.hoverStep = null; D.open.projection?.highlight(D.hover.chosenStep); });
    stepList.appendChild(row);
  });
  sheet.appendChild(stepList);

  if (op && op.rules.length > 0)
  {
    const rules = el("ul", "", "op-rules");
    for (const rule of op.rules) rules.appendChild(el("li", rule));
    sheet.appendChild(rules);
  }
  const foot = el("div", "", "op-foot");
  foot.append(el("span", "Scroll slabs to inspect blocks"), el("span", "Esc back to codespace"));
  sheet.appendChild(foot);
  listBody.appendChild(sheet);
}

export function renderData(name: string): void
{
  const datum = S.DESIGN.data[name];
  head(name, cssColor(Gold), () => setActive(null));
  if (datum?.summary) listBody.appendChild(el("p", datum.summary));
  if (datum?.layer) listBody.appendChild(el("p", "Held in the " + datum.layer + " layer", "meta"));
  const trace = designTrace(S.DESIGN.data, S.DESIGN.operations, name);
  if (trace.comesFrom.length > 0) hops(section("Comes from"), trace.comesFrom);
  if (trace.goesTo.length > 0) hops(section("Goes to"), trace.goesTo);
  const held = datum?.files ?? [];
  if (held.length > 0)
  {
    const rows = el("ul", "", "files shown");
    for (const path of held)
    {
      const row = el("li", path.split("/").pop() ?? path);
      row.title = path + (S.FILE_SUMMARIES.get(path) ? "\n" + S.FILE_SUMMARIES.get(path) : "");
      row.addEventListener("click", () => openFile(path));
      rows.appendChild(row);
      if (S.fileRecords.has(path)) addLeader(row, path, cssColor(Gold));
    }
    section("Files").appendChild(rows);
  }
  if (datum && (datum.rules?.length ?? 0) > 0)
  {
    const rules = el("ul", "", "rules");
    for (const rule of datum.rules!) rules.appendChild(el("li", rule));
    section("Rules").appendChild(rules);
  }
}

// Register with the campus at load; it calls through Hooks rather than importing this file.
Hooks.openDiff = openDiff;
