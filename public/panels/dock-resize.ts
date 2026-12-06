import { IsPhone } from "../core/state.js";

// The left panels that can be dragged to resize, which includes the always-on Insights panel.
const ResizablePanels = ["info", "showing", "insight"];

// Everything docked above the bottom bar keeps clear of it by its real height, which changes
// when the bar wraps or the font does.
const bottomDock = document.getElementById("dock-bottom") as HTMLElement;
new ResizeObserver(() => document.documentElement.style.setProperty("--dock-bottom-h", bottomDock.offsetHeight + "px")).observe(bottomDock);
const toolsBar = document.getElementById("tools");

const LeftWidthKey = "codespace.dock.leftWidth";
const RightWidthKey = "codespace.dock.rightWidth";

function MaxDockWidth(): number
{
  return Math.max(280, Math.min(620, Math.floor(window.innerWidth * 0.46)));
}

function LoadDockWidth(storageKey: string, cssVariable: string, minimumWidth: number): void
{
  try
  {
    const rawWidth = localStorage.getItem(storageKey);
    if (rawWidth === null)
    {
      return;
    }
    const width = Number(rawWidth);
    if (Number.isFinite(width) && width >= minimumWidth)
    {
      document.documentElement.style.setProperty(cssVariable, Math.min(MaxDockWidth(), Math.round(width)) + "px");
    }
  }
  catch
  {
    // storage can be off
  }
}

function BindWidthResize(handleElement: HTMLElement, dockElement: HTMLElement, side: "left" | "right"): void
{
  const cssVariable = side === "left" ? "--user-left-w" : "--user-right-w";
  const storageKey = side === "left" ? LeftWidthKey : RightWidthKey;
  const minimumWidth = side === "left" ? 220 : 260;
  let dragging = false;
  let startX = 0;
  let startWidth = 0;
  let lastWidth = 0;

  const StopDragging = (event: PointerEvent): void =>
  {
    if (!dragging)
    {
      return;
    }
    dragging = false;
    document.body.classList.remove("resizing-x");
    handleElement.classList.remove("active");
    if (handleElement.hasPointerCapture(event.pointerId))
    {
      handleElement.releasePointerCapture(event.pointerId);
    }
    try
    {
      localStorage.setItem(storageKey, String(Math.round(lastWidth)));
    }
    catch
    {
      // storage can be off
    }
  };

  handleElement.addEventListener("pointerdown", (event) =>
  {
    if (event.button !== 0 || IsPhone())
    {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    dragging = true;
    startX = event.clientX;
    startWidth = dockElement.getBoundingClientRect().width;
    lastWidth = startWidth;
    handleElement.setPointerCapture(event.pointerId);
    document.body.classList.add("resizing-x");
    handleElement.classList.add("active");
  });

  handleElement.addEventListener("pointermove", (event) =>
  {
    if (!dragging)
    {
      return;
    }
    const delta = side === "left" ? event.clientX - startX : startX - event.clientX;
    lastWidth = Math.max(minimumWidth, Math.min(MaxDockWidth(), startWidth + delta));
    document.documentElement.style.setProperty(cssVariable, Math.round(lastWidth) + "px");
  });

  handleElement.addEventListener("pointerup", StopDragging);
  handleElement.addEventListener("pointercancel", StopDragging);
  handleElement.addEventListener("dblclick", (event) =>
  {
    event.stopPropagation();
    document.documentElement.style.removeProperty(cssVariable);
    try
    {
      localStorage.removeItem(storageKey);
    }
    catch
    {
      // storage can be off
    }
  });
}

function BindHeightResize(panelElement: HTMLElement, dockLeftElement: HTMLElement): void
{
  const handleElement = document.createElement("div");
  handleElement.className = "panel-resize-y";
  handleElement.title = "Drag to resize height · Double-click to reset";
  panelElement.appendChild(handleElement);
  let dragging = false;
  let startY = 0;
  let startHeight = 0;

  const StopDragging = (event: PointerEvent): void =>
  {
    if (!dragging)
    {
      return;
    }
    dragging = false;
    document.body.classList.remove("resizing-y");
    handleElement.classList.remove("active");
    if (handleElement.hasPointerCapture(event.pointerId))
    {
      handleElement.releasePointerCapture(event.pointerId);
    }
  };

  handleElement.addEventListener("pointerdown", (event) =>
  {
    if (event.button !== 0 || IsPhone() || panelElement.classList.contains("collapsed"))
    {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    dragging = true;
    startY = event.clientY;
    startHeight = panelElement.getBoundingClientRect().height;
    handleElement.setPointerCapture(event.pointerId);
    document.body.classList.add("resizing-y");
    handleElement.classList.add("active");
  });

  handleElement.addEventListener("pointermove", (event) =>
  {
    if (!dragging)
    {
      return;
    }
    const maxHeight = Math.max(140, dockLeftElement.clientHeight - (toolsBar?.offsetHeight ?? 0) - 24);
    const nextHeight = Math.max(100, Math.min(maxHeight, startHeight + (event.clientY - startY)));
    panelElement.style.height = Math.round(nextHeight) + "px";
    panelElement.style.maxHeight = "none";
    panelElement.style.flex = "0 0 auto";
  });

  handleElement.addEventListener("pointerup", StopDragging);
  handleElement.addEventListener("pointercancel", StopDragging);
  handleElement.addEventListener("dblclick", (event) =>
  {
    event.stopPropagation();
    panelElement.style.height = "";
    panelElement.style.maxHeight = "";
    panelElement.style.flex = "";
  });
}

function SetupDockResize(): void
{
  LoadDockWidth(LeftWidthKey, "--user-left-w", 220);
  LoadDockWidth(RightWidthKey, "--user-right-w", 260);
  const dockLeftElement = document.getElementById("dock-left");
  const dockRightElement = document.getElementById("dock-right");
  if (dockLeftElement !== null)
  {
    if (toolsBar !== null)
    {
      const handleElement = document.createElement("div");
      handleElement.className = "dock-resize-x right";
      handleElement.title = "Drag to resize · Double-click to reset";
      toolsBar.appendChild(handleElement);
      BindWidthResize(handleElement, dockLeftElement, "left");
    }
    for (const panelId of ResizablePanels)
    {
      const panelElement = document.getElementById(panelId);
      if (panelElement === null)
      {
        continue;
      }
      const handleElement = document.createElement("div");
      handleElement.className = "dock-resize-x right";
      handleElement.title = "Drag to resize · Double-click to reset";
      panelElement.appendChild(handleElement);
      BindWidthResize(handleElement, dockLeftElement, "left");
      BindHeightResize(panelElement, dockLeftElement);
    }
  }
  if (dockRightElement !== null)
  {
    const handleElement = document.createElement("div");
    handleElement.className = "dock-resize-x left";
    handleElement.title = "Drag to resize · Double-click to reset";
    dockRightElement.appendChild(handleElement);
    BindWidthResize(handleElement, dockRightElement, "right");
  }
}

SetupDockResize();
