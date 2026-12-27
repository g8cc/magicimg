(() => {
  "use strict";

  // Progressive enhancement: motion only hides elements when JS is running.
  document.documentElement.classList.add("js");

  const MAX_FILE_SIZE = 10 * 1024 * 1024;
  const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

  const uploadState = document.getElementById("upload-state");
  const statusState = document.getElementById("status-state");
  const resultState = document.getElementById("result-state");
  const statusText = document.getElementById("status-text");
  const errorMsg = document.getElementById("error-msg");
  const dropzone = document.getElementById("dropzone");
  const fileInput = document.getElementById("file-input");
  const resultCompare = document.getElementById("result-compare");
  const resultImg = document.getElementById("result-img");
  const originalPreview = document.getElementById("original-preview");
  const resultMeta = document.getElementById("result-meta");
  const downloadBtn = document.getElementById("download-btn");
  const resetBtn = document.getElementById("reset-btn");

  let busy = false;
  let statusTimer = null;
  let originalUrl = null;
  let resultUrl = null;

  function showState(name) {
    uploadState.hidden = name !== "upload";
    statusState.hidden = name !== "status";
    resultState.hidden = name !== "result";
  }

  function showError(message) {
    errorMsg.textContent = message;
    errorMsg.hidden = !message;
  }

  function clearUrls() {
    if (originalUrl) URL.revokeObjectURL(originalUrl);
    if (resultUrl) URL.revokeObjectURL(resultUrl);
    originalUrl = null;
    resultUrl = null;
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + " KB";
    return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  }

  function baseName(name) {
    return (name || "image").replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9-_]+/g, "-") || "image";
  }

  function stopStatusTimer() {
    if (statusTimer) {
      clearTimeout(statusTimer);
      statusTimer = null;
    }
  }

  async function processFile(file) {
    if (busy) return;
    showError("");

    if (!file) {
      showError("Please choose an image to upload.");
      return;
    }
    if (file.type && !ALLOWED_TYPES.has(file.type)) {
      showError("Only JPG, PNG and WebP images are supported.");
      return;
    }
    if (!file.type) {
      showError("We could not read that file. Use a valid JPG, PNG or WebP image.");
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      showError("That image is too large. Please choose a file under 10 MB.");
      return;
    }
    if (file.size === 0) {
      showError("That file is empty. Please choose another image.");
      return;
    }

    busy = true;
    showState("status");
    statusText.textContent = "Uploading...";
    // PRD F2: distinct Uploading / Removing background / Ready states.
    statusTimer = setTimeout(() => {
      if (busy) statusText.textContent = "Removing background...";
    }, 450);

    const form = new FormData();
    form.append("file", file, file.name || "image.png");

    try {
      // Give the browser one frame to paint the status before the upload begins.
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const response = await fetch("/api/remove-background", { method: "POST", body: form });

      if (!response.ok) {
        let message = "We could not remove the background. Please try again.";
        try {
          const data = await response.json();
          if (data && typeof data.error === "string") message = data.error;
        } catch {
          // Keep the generic message for non-JSON responses.
        }
        showError(message);
        showState("upload");
        return;
      }

      const blob = await response.blob();
      if (!blob.type.toLowerCase().includes("image/png")) {
        showError("The processing service returned an unexpected result.");
        showState("upload");
        return;
      }

      statusText.textContent = "Preparing your result...";
      clearUrls();
      originalUrl = URL.createObjectURL(file);
      resultUrl = URL.createObjectURL(blob);

      originalPreview.src = originalUrl;
      resultImg.src = resultUrl;
      resultCompare.style.setProperty("--pos", "50%");
      const handle = resultCompare.querySelector(".compare-handle");
      if (handle) handle.setAttribute("aria-valuenow", "50");

      resultMeta.textContent = `${file.name} (${formatBytes(file.size)}) → PNG (${formatBytes(blob.size)})`;
      downloadBtn.href = resultUrl;
      downloadBtn.download = `${baseName(file.name)}-no-bg.png`;
      showState("result");
    } catch {
      showError("Network error. Please check your connection and try again.");
      showState("upload");
    } finally {
      stopStatusTimer();
      busy = false;
    }
  }

  // Upload interactions
  dropzone.addEventListener("click", () => fileInput.click());
  dropzone.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      fileInput.click();
    }
  });
  fileInput.addEventListener("change", () => {
    if (fileInput.files && fileInput.files[0]) processFile(fileInput.files[0]);
    fileInput.value = "";
  });

  ["dragenter", "dragover"].forEach((type) => {
    dropzone.addEventListener(type, (event) => {
      event.preventDefault();
      dropzone.classList.add("dragover");
    });
  });
  ["dragleave", "dragend"].forEach((type) => {
    dropzone.addEventListener(type, () => dropzone.classList.remove("dragover"));
  });
  dropzone.addEventListener("drop", (event) => {
    event.preventDefault();
    dropzone.classList.remove("dragover");
    if (event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0]) {
      processFile(event.dataTransfer.files[0]);
    }
  });

  resetBtn.addEventListener("click", () => {
    clearUrls();
    showError("");
    showState("upload");
  });

  // Compare sliders (both the live result and the static examples)
  function bindCompare(el) {
    const handle = el.querySelector(".compare-handle");
    if (!handle) return;
    let dragging = false;

    function setPosition(clientX) {
      const rect = el.getBoundingClientRect();
      if (!rect.width) return;
      const pos = Math.min(100, Math.max(0, ((clientX - rect.left) / rect.width) * 100));
      el.style.setProperty("--pos", pos.toFixed(2) + "%");
      handle.setAttribute("aria-valuenow", String(Math.round(pos)));
    }

    function onMove(event) {
      if (!dragging) return;
      setPosition(event.clientX);
    }

    function onUp() {
      dragging = false;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    }

    el.addEventListener("pointerdown", (event) => {
      dragging = true;
      setPosition(event.clientX);
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });

    handle.addEventListener("keydown", (event) => {
      const current = Number(handle.getAttribute("aria-valuenow")) || 50;
      let next = current;
      if (event.key === "ArrowLeft") next = Math.max(0, current - 5);
      else if (event.key === "ArrowRight") next = Math.min(100, current + 5);
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = 100;
      else return;
      event.preventDefault();
      el.style.setProperty("--pos", next + "%");
      handle.setAttribute("aria-valuenow", String(next));
    });
  }

  document.querySelectorAll(".compare").forEach(bindCompare);

  // Orchestrated page-load + scroll reveal
  const groups = new Map();
  document.querySelectorAll(".reveal").forEach((el) => {
    const parent = el.parentElement;
    const index = groups.get(parent) || 0;
    groups.set(parent, index + 1);
    el.style.setProperty("--d", Math.min(index, 4) * 80 + "ms");
  });

  requestAnimationFrame(() => {
    document.querySelectorAll(".enter").forEach((el) => el.classList.add("in"));
  });

  const revealEls = document.querySelectorAll(".reveal");
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("in");
        observer.unobserve(entry.target);
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -32px 0px" });
    revealEls.forEach((el) => observer.observe(el));
  } else {
    revealEls.forEach((el) => el.classList.add("in"));
  }

  // Scroll rail reinforces the cut-line motif
  const scrollBar = document.getElementById("scroll-bar");
  if (scrollBar) {
    let ticking = false;
    const updateScroll = () => {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const ratio = max > 0 ? Math.min(1, window.scrollY / max) : 0;
      scrollBar.style.transform = `scaleX(${ratio.toFixed(4)})`;
      ticking = false;
    };
    window.addEventListener("scroll", () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(updateScroll);
    }, { passive: true });
    updateScroll();
  }
})();
