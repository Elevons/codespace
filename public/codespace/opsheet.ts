import { S, IsPhone } from "../core/state.js";
import { OpenDiffAsync } from "../panels/diff.js";
import { DesignTrace, FolderColor, FolderOf } from "../core/rules.js";
import { IsChanged, OperationFiles } from "./designconst.js";
import { D, Gold, Hooks, ISpot, CssColor, El, listBody } from "./designstate.js";
import { ClearHovered, SetHovered } from "./choice.js";
import { AddLeader, FoldControl, Head, Hops, OpenFile, Section, SetChosenStep } from "./sheetkit.js";

function FolderLabel(folder: string): string
{
  return folder === "" ? "(root)" : folder + "/";
}

function WhereOf(paths: string[]): string
{
  const folders = [...new Set(paths.map(FolderOf))];
  if (folders.length === 0) return "";
  if (folders.length === 1) return FolderLabel(folders[0]);
  return folders.map((folder) => folder.split("/").pop() || "(root)").join(" + ");
}

// An operation reads as a sheet: what it takes in and puts out, the folders it spans, then one card per step.
export function RenderOperation(spot: ISpot): void
{
  const op = S.DESIGN.operations[spot.name];
  const KnownPaths = (paths: readonly string[]): string[] => paths.filter((path) => S.fileRecords.has(path));
  const sheet = El("div", "", "op-sheet");
  const top = El("div", "", "op-head");
  const back = El("button", "←", "op-back");
  back.type = "button";
  back.title = "Back to the map";
  back.setAttribute("aria-label", "Back to the map");
  back.addEventListener("click", () => Hooks.stepBack());
  top.append(back, El("h2", spot.name, "op-title"));
  if (IsPhone()) top.appendChild(FoldControl());
  sheet.appendChild(top);

  const files = KnownPaths(OperationFiles(spot.name));
  const folders = [...new Set(files.map(FolderOf))];
  const sub = [spot.subsystem, files.length + (files.length === 1 ? " file" : " files"), folders.length + (folders.length === 1 ? " folder zone" : " folder zones")].filter((part) => part !== null);
  sheet.appendChild(El("div", sub.join(" · "), "op-sub"));

  if (op !== undefined && (op.reads.length > 0 || op.writes.length > 0))
  {
    const io = El("div", "", "op-io");
    for (const [kind, names] of [["reads", op.reads], ["writes", op.writes]] as const)
      for (const name of names)
      {
        const chip = El("span", "", "io-chip " + kind);
        chip.append(El("b", kind === "reads" ? "READS" : "WRITES"), document.createTextNode(" " + name));
        chip.addEventListener("click", () => Hooks.setActive({ kind: "datum", name }));
        chip.addEventListener("pointerenter", () => SetHovered({ kind: "datum", name }));
        chip.addEventListener("pointerleave", () => ClearHovered("datum", name));
        io.appendChild(chip);
      }
    sheet.appendChild(io);
  }

  if (folders.length > 0)
  {
    const zones = El("div", "", "op-zones");
    zones.appendChild(El("span", "ZONES", "zones-label"));
    for (const folder of folders)
    {
      const chip = El("span", "", "zone-chip");
      const dot = El("i", "", "dot");
      dot.style.setProperty("--c", FolderColor(folder + "/x"));
      chip.title = folder;
      chip.append(dot, El("span", FolderLabel(folder), "zone-name"));
      zones.appendChild(chip);
    }
    sheet.appendChild(zones);
  }

  const steps = op !== undefined && op.steps.length > 0 ? op.steps.map((step) => ({ text: step.text, files: KnownPaths(step.files) })) : [{ text: "Files", files }];
  const stepList = El("ol", "", "op-steps");
  for (const [index, entry] of steps.entries())
  {
    const row = El("li", "", "op-step");
    const on = D.hover.chosenStep === index;
    const changed = entry.files.filter(IsChanged);
    row.classList.toggle("on", on);
    row.classList.toggle("changed", changed.length > 0);
    row.appendChild(El("span", index + 1 + ".", "n"));
    row.appendChild(El("span", entry.text, "text"));
    const where = WhereOf(entry.files);
    const whereText = where + (changed.length > 0 ? " · " + changed.length + " changed" : "");
    const whereEl = El("span", whereText, "where");
    whereEl.title = whereText;
    row.appendChild(whereEl);
    if (on)
    {
      const pills = El("div", "", "step-files");
      for (const path of entry.files)
      {
        const summary = S.FILE_SUMMARIES.get(path);
        const pill = El("button", path.split("/").pop() ?? path, "file-pill");
        pill.type = "button";
        pill.title = path + (summary !== undefined ? "\n" + summary : "");
        pill.addEventListener("click", (event) => { event.stopPropagation(); OpenFile(path); });
        pills.appendChild(pill);
        AddLeader(pill, path, "#3fe0ff");
        if (IsChanged(path))
        {
          const mini = El("button", "diff", "diff-btn mini");
          mini.type = "button";
          mini.title = "Show the change in " + path;
          mini.addEventListener("click", (event) => { event.stopPropagation(); OpenDiffAsync([path]); });
          pills.appendChild(mini);
        }
      }
      if (changed.length > 0)
      {
        const diff = El("button", "Diff · " + changed.length + (changed.length === 1 ? " file" : " files"), "diff-btn");
        diff.type = "button";
        diff.title = "Show what changed in this step's files since the last commit";
        diff.addEventListener("click", (event) => { event.stopPropagation(); OpenDiffAsync(changed); });
        pills.appendChild(diff);
      }
      row.appendChild(pills);
    }
    row.addEventListener("click", () => SetChosenStep(on ? null : index));
    row.addEventListener("pointerenter", () => { D.hover.hoverStep = index; D.open.projection?.Highlight(index); });
    row.addEventListener("pointerleave", () => { D.hover.hoverStep = null; D.open.projection?.Highlight(D.hover.chosenStep); });
    stepList.appendChild(row);
  }
  sheet.appendChild(stepList);

  if (op !== undefined && op.rules.length > 0)
  {
    const rules = El("ul", "", "op-rules");
    for (const rule of op.rules) rules.appendChild(El("li", rule));
    sheet.appendChild(rules);
  }
  const foot = El("div", "", "op-foot");
  foot.append(El("span", "Scroll slabs to inspect blocks"), El("span", "Esc back to codespace"));
  sheet.appendChild(foot);
  listBody.appendChild(sheet);
}

export function RenderData(name: string): void
{
  const datum = S.DESIGN.data[name];
  Head(name, CssColor(Gold), () => Hooks.setActive(null));
  if (datum?.summary !== undefined) listBody.appendChild(El("p", datum.summary));
  if (datum?.layer !== undefined) listBody.appendChild(El("p", "Held in the " + datum.layer + " layer", "meta"));
  const trace = DesignTrace(S.DESIGN.data, S.DESIGN.operations, name);
  if (trace.comesFrom.length > 0) Hops(Section("Comes from"), trace.comesFrom);
  if (trace.goesTo.length > 0) Hops(Section("Goes to"), trace.goesTo);
  const held = datum?.files ?? [];
  if (held.length > 0)
  {
    const rows = El("ul", "", "files shown");
    for (const path of held)
    {
      const summary = S.FILE_SUMMARIES.get(path);
      const row = El("li", path.split("/").pop() ?? path);
      row.title = path + (summary !== undefined ? "\n" + summary : "");
      row.addEventListener("click", () => OpenFile(path));
      rows.appendChild(row);
      if (S.fileRecords.has(path)) AddLeader(row, path, CssColor(Gold));
    }
    Section("Files").appendChild(rows);
  }
  if (datum !== undefined && (datum.rules?.length ?? 0) > 0)
  {
    const rules = El("ul", "", "rules");
    for (const rule of datum.rules ?? []) rules.appendChild(El("li", rule));
    Section("Rules").appendChild(rules);
  }
}

// Register with the campus at boot; it calls through Hooks rather than importing this file.
export function RegisterOpSheet(): void
{
  Hooks.openDiff = OpenDiffAsync;
}
