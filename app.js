/* =========================================================
   Type & Tamarind — Minimal Portfolio & Photo Editor
   ========================================================= */

(function () {
  const rawData = window.TT_PORTFOLIO;
  if (!rawData || !Array.isArray(rawData.projects)) return;

  const DEFAULT_PROJECTS = JSON.parse(JSON.stringify(rawData.projects));
  let projects = JSON.parse(JSON.stringify(rawData.projects));

  let activeFilter = "all";
  let activeIndex = 0;
  let isEditMode = false;
  let pendingTarget = null; // { type: "chapter", chIdx } | { type: "cover" }
  let draggedChIdx = null;
  let draggedMedia = null; // { chIdx, mIdx }

  const DB_NAME = "tt_portfolio_db";
  const STORE_NAME = "edits";
  const STORE_KEY = "overrides_v2";
  const LS_KEY = "tt_portfolio_overrides_v2";
  let overrides = {};

  const projectsGrid = document.getElementById("projectsGrid");
  const filterTabs = document.querySelectorAll(".filter-tab");

  const caseView = document.getElementById("caseView");
  const caseScroll = document.getElementById("caseScroll");
  const closeCaseBtn = document.getElementById("closeCaseBtn");
  const prevCaseBtn = document.getElementById("prevCaseBtn");
  const nextCaseBtn = document.getElementById("nextCaseBtn");
  const footerPrevBtn = document.getElementById("footerPrevBtn");
  const footerNextBtn = document.getElementById("footerNextBtn");

  const editModeBtn = document.getElementById("editModeBtn");
  const editStrip = document.getElementById("editStrip");
  const exportDataBtn = document.getElementById("exportDataBtn");
  const resetProjectBtn = document.getElementById("resetProjectBtn");
  const photoFileInput = document.getElementById("photoFileInput");

  const caseBarMeta = document.getElementById("caseBarMeta");
  const caseTitle = document.getElementById("caseTitle");
  const caseSummary = document.getElementById("caseSummary");
  const caseMeta = document.getElementById("caseMeta");
  const caseCoverImg = document.getElementById("caseCoverImg");
  const caseCoverFig = caseCoverImg.closest(".case-cover");
  const caseChapters = document.getElementById("caseChapters");
  const casePalette = document.getElementById("casePalette");
  const caseTypography = document.getElementById("caseTypography");
  const footerPrevName = document.getElementById("footerPrevName");
  const footerNextName = document.getElementById("footerNextName");

  const lightbox = document.getElementById("lightbox");
  const lightboxImg = document.getElementById("lightboxImg");
  const lightboxCaption = document.getElementById("lightboxCaption");
  const lightboxClose = document.getElementById("lightboxClose");

  const copyEmailBtn = document.getElementById("copyEmailBtn");
  const toastEl = document.getElementById("toast");

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => {
      toastEl.hidden = true;
    }, 2600);
  }

  /* ---------------------------------------------------------
     Persistence (IndexedDB with localStorage fallback)
     --------------------------------------------------------- */
  function openDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error("No IDB"));
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE_NAME)) {
          req.result.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function applyOverrides(map) {
    if (!map || typeof map !== "object") return;
    overrides = map;
    projects = DEFAULT_PROJECTS.map((def) => {
      if (!overrides[def.id]) return JSON.parse(JSON.stringify(def));
      const copy = JSON.parse(JSON.stringify(overrides[def.id]));
      copy.index = def.index;
      return copy;
    });
  }

  async function loadSavedProjects() {
    try {
      const db = await openDb();
      const saved = await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const getReq = tx.objectStore(STORE_NAME).get(STORE_KEY);
        getReq.onsuccess = () => resolve(getReq.result);
        getReq.onerror = () => reject(getReq.error);
      });
      if (saved && typeof saved === "object" && !Array.isArray(saved)) {
        applyOverrides(saved);
        return;
      }
    } catch {
      try {
        const raw = localStorage.getItem(LS_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            applyOverrides(parsed);
          }
        }
      } catch {}
    }
  }

  async function persistOverrides() {
    try {
      const db = await openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).put(overrides, STORE_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      try {
        localStorage.setItem(LS_KEY, JSON.stringify(overrides));
      } catch {
        showToast("Browser storage full — click Save data.js to keep changes");
      }
    }
  }

  async function saveProjects() {
    const active = projects[activeIndex];
    if (active) {
      overrides[active.id] = JSON.parse(JSON.stringify(active));
    }
    await persistOverrides();
  }

  /* ---------------------------------------------------------
     Image File Optimization (Browser Canvas)
     --------------------------------------------------------- */
  function fileToOptimizedDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error);
      reader.onload = () => {
        if (file.type === "image/gif" || file.type === "image/svg+xml") {
          return resolve(reader.result);
        }
        const img = new Image();
        img.onerror = () => resolve(reader.result);
        img.onload = () => {
          const maxW = 1600;
          const scale = img.width > maxW ? maxW / img.width : 1;
          const w = Math.round(img.width * scale);
          const h = Math.round(img.height * scale);
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, w, h);
          const outMime = file.type === "image/png" ? "image/png" : "image/jpeg";
          resolve(canvas.toDataURL(outMime, 0.88));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function cleanCaptionFromName(filename) {
    return filename
      .replace(/\.[^/.]+$/, "")
      .replace(/[-_]+/g, " ")
      .trim();
  }

  async function handleFilesSelected(files) {
    if (!files || !files.length || !pendingTarget) return;
    const p = projects[activeIndex];
    const imageFiles = Array.from(files).filter((f) => f.type.startsWith("image/"));
    if (!imageFiles.length) return;

    if (pendingTarget.type === "cover") {
      const dataUrl = await fileToOptimizedDataUrl(imageFiles[0]);
      p.coverImage = dataUrl;
      p.coverAlt = cleanCaptionFromName(imageFiles[0].name) || p.client;
      await saveProjects();
      renderGrid();
      renderCaseContent(p);
      showToast("Cover photo updated");
      pendingTarget = null;
      return;
    }

    const ch = p.chapters[pendingTarget.chIdx];
    if (!ch) return;

    for (const file of imageFiles) {
      const dataUrl = await fileToOptimizedDataUrl(file);
      ch.media.push({
        src: dataUrl,
        caption: cleanCaptionFromName(file.name) || "Project artifact",
        layout: "half"
      });
    }

    await saveProjects();
    renderCaseContent(p);
    showToast(`Added ${imageFiles.length} photo${imageFiles.length > 1 ? "s" : ""}`);
    pendingTarget = null;
  }

  /* ---------------------------------------------------------
     Grid & Case Study Rendering
     --------------------------------------------------------- */
  function renderGrid() {
    const list =
      activeFilter === "all"
        ? projects
        : projects.filter((p) => p.category === activeFilter);

    projectsGrid.innerHTML = list
      .map(
        (p) => `
      <article class="project-card" tabindex="0" role="button" aria-label="View ${p.client} case study" data-id="${p.id}">
        <div class="card-frame ${p.coverFit === "contain" ? "is-contain" : ""}" ${p.coverBg ? `style="background:${p.coverBg}"` : ""}>
          <img src="${p.coverImage}" alt="${p.coverAlt}" loading="lazy" />
        </div>
        <div class="card-info">
          <h3 class="card-client">${p.client}</h3>
          <span class="card-discipline">${p.discipline}</span>
        </div>
      </article>
    `
      )
      .join("");

    projectsGrid.querySelectorAll(".project-card").forEach((card) => {
      const open = () => openCase(card.dataset.id);
      card.addEventListener("click", open);
      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          open();
        }
      });
    });
  }

  async function moveChapter(p, fromIdx, toIdx) {
    if (fromIdx === toIdx || toIdx < 0 || toIdx >= p.chapters.length) return;
    const [moved] = p.chapters.splice(fromIdx, 1);
    p.chapters.splice(toIdx, 0, moved);
    p.chapters.forEach((ch, idx) => {
      ch.number = String(idx + 1).padStart(2, "0");
    });
    await saveProjects();
    renderCaseContent(p);
    showToast(`Moved "${moved.title}" to Section ${moved.number}`);
  }

  async function moveMedia(p, fromCh, fromM, toCh, toM) {
    const srcArr = p.chapters[fromCh]?.media;
    const dstArr = p.chapters[toCh]?.media;
    if (!srcArr || !dstArr) return;
    if (fromCh === toCh && (fromM === toM || toM < 0 || toM >= srcArr.length)) return;
    const [moved] = srcArr.splice(fromM, 1);
    if (!moved) return;
    const insertIdx = Math.max(0, Math.min(toM, dstArr.length));
    dstArr.splice(insertIdx, 0, moved);
    await saveProjects();
    renderCaseContent(p);
  }

  function renderCaseContent(p) {
    caseBarMeta.textContent = `${p.index} / ${p.client}`;
    caseTitle.textContent = p.client;
    caseSummary.textContent = p.summary;

    caseMeta.innerHTML = p.meta
      .map(
        (m) => `
      <div class="meta-item">
        <dt>${m.label}</dt>
        <dd>${m.value}</dd>
      </div>
    `
      )
      .join("");

    caseCoverImg.src = p.coverImage;
    caseCoverImg.alt = p.coverAlt;

    const existingSwap = caseCoverFig.querySelector(".cover-swap-btn");
    if (existingSwap) existingSwap.remove();
    if (isEditMode) {
      const swapBtn = document.createElement("button");
      swapBtn.className = "cover-swap-btn mono";
      swapBtn.textContent = "+ Change Cover";
      swapBtn.addEventListener("click", () => {
        pendingTarget = { type: "cover" };
        photoFileInput.multiple = false;
        photoFileInput.value = "";
        photoFileInput.click();
      });
      caseCoverFig.appendChild(swapBtn);
    }

    caseChapters.innerHTML = p.chapters
      .map(
        (ch, chIdx) => `
      <section class="chapter ${isEditMode ? "is-editable" : ""}" data-ch-idx="${chIdx}" ${isEditMode ? 'draggable="true"' : ""}>
        ${
          isEditMode
            ? `<div class="chapter-reorder-bar">
                <span class="drag-handle mono" title="Drag section container to reorder">⋮⋮ Drag Section ${ch.number}</span>
                <div class="chapter-move-btns">
                  <button class="media-ctrl-btn" data-move="up" ${chIdx === 0 ? "disabled" : ""} aria-label="Move section up">↑ Up</button>
                  <button class="media-ctrl-btn" data-move="down" ${chIdx === p.chapters.length - 1 ? "disabled" : ""} aria-label="Move section down">↓ Down</button>
                </div>
              </div>`
            : ""
        }
        <div class="chapter-head">
          <div>
            <span class="mono chapter-num">Section ${ch.number}</span>
            <h2 class="chapter-title">${ch.title}</h2>
          </div>
          <p class="chapter-text">${ch.text}</p>
        </div>
        <div class="chapter-media">
          ${ch.media
            .map(
              (m, mIdx) => `
            <figure class="media-fig ${m.layout === "full" ? "is-full" : ""} ${isEditMode ? "is-editable" : ""}" data-ch="${chIdx}" data-m="${mIdx}" ${isEditMode ? 'draggable="true"' : 'tabindex="0" role="button"'}>
              <div class="media-box">
                ${
                  isEditMode
                    ? `<div class="media-edit-bar">
                        <button class="media-ctrl-btn" data-action="up" ${mIdx === 0 ? "disabled" : ""} title="Move photo up">↑</button>
                        <button class="media-ctrl-btn" data-action="down" ${mIdx === ch.media.length - 1 ? "disabled" : ""} title="Move photo down">↓</button>
                        <button class="media-ctrl-btn" data-action="layout" title="Toggle Half / Full width">${m.layout === "full" ? "Full" : "Half"}</button>
                        <button class="media-ctrl-btn" data-action="cover" title="Use as cover photo">Cover</button>
                        <button class="media-ctrl-btn media-remove-btn" data-action="remove" aria-label="Remove photo" title="Remove photo">−</button>
                      </div>`
                    : ""
                }
                <img src="${m.src}" alt="${m.caption}" loading="lazy" />
              </div>
              ${
                isEditMode
                  ? `<input class="caption-input" type="text" value="${m.caption.replace(/"/g, "&quot;")}" data-ch="${chIdx}" data-m="${mIdx}" aria-label="Edit photo caption" />`
                  : `<figcaption>${m.caption}</figcaption>`
              }
            </figure>
          `
            )
            .join("")}
          ${
            isEditMode
              ? `<button class="add-photo-card" data-add-ch="${chIdx}" type="button" aria-label="Add photos to ${ch.title}">
                  <span class="add-plus">+</span>
                  <span class="mono">Add Photo(s)</span>
                </button>`
              : ""
          }
        </div>
      </section>
    `
      )
      .join("");

    if (isEditMode) {
      caseChapters.querySelectorAll(".chapter.is-editable").forEach((sec) => {
        const chIdx = Number(sec.dataset.chIdx);

        sec.addEventListener("dragstart", (e) => {
          if (e.target && e.target.tagName === "INPUT") {
            e.preventDefault();
            return;
          }
          draggedChIdx = chIdx;
          sec.classList.add("is-dragging");
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", String(chIdx));
        });

        sec.addEventListener("dragend", () => {
          draggedChIdx = null;
          caseChapters.querySelectorAll(".chapter").forEach((el) => {
            el.classList.remove("is-dragging", "is-drop-target");
          });
        });

        sec.addEventListener("dragover", (e) => {
          if (draggedChIdx === null || draggedChIdx === chIdx) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          sec.classList.add("is-drop-target");
        });

        sec.addEventListener("dragleave", (e) => {
          if (!sec.contains(e.relatedTarget)) {
            sec.classList.remove("is-drop-target");
          }
        });

        sec.addEventListener("drop", async (e) => {
          if (draggedChIdx === null || draggedChIdx === chIdx) return;
          e.preventDefault();
          const from = draggedChIdx;
          draggedChIdx = null;
          await moveChapter(p, from, chIdx);
        });
      });

      caseChapters.querySelectorAll("[data-move]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const sec = btn.closest(".chapter");
          const chIdx = Number(sec.dataset.chIdx);
          const delta = btn.dataset.move === "up" ? -1 : 1;
          await moveChapter(p, chIdx, chIdx + delta);
        });
      });

      caseChapters.querySelectorAll(".media-fig.is-editable").forEach((fig) => {
        const chIdx = Number(fig.dataset.ch);
        const mIdx = Number(fig.dataset.m);

        fig.addEventListener("dragstart", (e) => {
          if (e.target && e.target.tagName === "INPUT") {
            e.preventDefault();
            return;
          }
          e.stopPropagation();
          draggedChIdx = null;
          draggedMedia = { chIdx, mIdx };
          fig.classList.add("is-dragging");
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", `${chIdx}:${mIdx}`);
        });

        fig.addEventListener("dragend", (e) => {
          e.stopPropagation();
          draggedMedia = null;
          caseChapters.querySelectorAll(".media-fig").forEach((el) => {
            el.classList.remove("is-dragging", "is-drop-target");
          });
        });

        fig.addEventListener("dragover", (e) => {
          if (!draggedMedia) return;
          if (draggedMedia.chIdx === chIdx && draggedMedia.mIdx === mIdx) return;
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = "move";
          fig.classList.add("is-drop-target");
        });

        fig.addEventListener("dragleave", (e) => {
          if (!fig.contains(e.relatedTarget)) {
            fig.classList.remove("is-drop-target");
          }
        });

        fig.addEventListener("drop", async (e) => {
          if (!draggedMedia) return;
          e.preventDefault();
          e.stopPropagation();
          const from = draggedMedia;
          draggedMedia = null;
          await moveMedia(p, from.chIdx, from.mIdx, chIdx, mIdx);
        });
      });

      caseChapters.querySelectorAll(".media-ctrl-btn[data-action]").forEach((btn) => {
        btn.addEventListener("click", async (e) => {
          e.stopPropagation();
          const fig = btn.closest(".media-fig");
          const chIdx = Number(fig.dataset.ch);
          const mIdx = Number(fig.dataset.m);
          const ch = p.chapters[chIdx];
          const item = ch.media[mIdx];
          const action = btn.dataset.action;

          if (action === "up") {
            await moveMedia(p, chIdx, mIdx, chIdx, mIdx - 1);
          } else if (action === "down") {
            await moveMedia(p, chIdx, mIdx, chIdx, mIdx + 1);
          } else if (action === "remove") {
            ch.media.splice(mIdx, 1);
            await saveProjects();
            renderCaseContent(p);
            showToast("Photo removed");
          } else if (action === "layout") {
            item.layout = item.layout === "full" ? "half" : "full";
            await saveProjects();
            renderCaseContent(p);
          } else if (action === "cover") {
            p.coverImage = item.src;
            p.coverAlt = item.caption;
            await saveProjects();
            renderGrid();
            renderCaseContent(p);
            showToast("Set as project cover");
          }
        });
      });

      caseChapters.querySelectorAll(".caption-input").forEach((input) => {
        input.addEventListener("change", async () => {
          const item = p.chapters[Number(input.dataset.ch)]?.media[Number(input.dataset.m)];
          if (item) {
            item.caption = input.value.trim();
            await saveProjects();
          }
        });
      });

      caseChapters.querySelectorAll(".add-photo-card").forEach((addBtn) => {
        const chIdx = Number(addBtn.dataset.addCh);
        addBtn.addEventListener("click", () => {
          pendingTarget = { type: "chapter", chIdx };
          photoFileInput.multiple = true;
          photoFileInput.value = "";
          photoFileInput.click();
        });
        addBtn.addEventListener("dragover", (e) => {
          if (draggedChIdx !== null || draggedMedia !== null) return;
          e.preventDefault();
          addBtn.classList.add("is-dragover");
        });
        addBtn.addEventListener("dragleave", () => addBtn.classList.remove("is-dragover"));
        addBtn.addEventListener("drop", async (e) => {
          if (draggedChIdx !== null || draggedMedia !== null) return;
          e.preventDefault();
          addBtn.classList.remove("is-dragover");
          pendingTarget = { type: "chapter", chIdx };
          await handleFilesSelected(e.dataTransfer.files);
        });
      });
    } else {
      caseChapters.querySelectorAll(".media-fig").forEach((fig) => {
        const zoom = () => {
          const item = p.chapters[Number(fig.dataset.ch)]?.media[Number(fig.dataset.m)];
          if (item) openLightbox(item.src, item.caption);
        };
        fig.addEventListener("click", zoom);
        fig.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            zoom();
          }
        });
      });
    }

    casePalette.innerHTML = p.palette
      .map(
        (hex) => `
      <span class="swatch">
        <span class="swatch-chip" style="background:${hex}"></span>
        ${hex}
      </span>
    `
      )
      .join("");

    caseTypography.textContent = p.typography;
  }

  function openCase(id, pushHash = true) {
    const idx = projects.findIndex((p) => p.id === id);
    if (idx === -1) return;
    activeIndex = idx;

    const p = projects[idx];
    const prevIdx = (idx - 1 + projects.length) % projects.length;
    const nextIdx = (idx + 1) % projects.length;

    renderCaseContent(p);
    footerPrevName.textContent = projects[prevIdx].client;
    footerNextName.textContent = projects[nextIdx].client;

    caseView.hidden = false;
    document.body.classList.add("no-scroll");
    caseScroll.scrollTop = 0;

    if (pushHash) {
      history.replaceState(null, "", `#project=${p.id}`);
    }
  }

  function closeCase() {
    caseView.hidden = true;
    document.body.classList.remove("no-scroll");
    if (window.location.hash.startsWith("#project=")) {
      history.replaceState(null, "", "#work");
    }
  }

  function stepCase(delta) {
    const next = (activeIndex + delta + projects.length) % projects.length;
    openCase(projects[next].id);
  }

  function toggleEditMode() {
    isEditMode = !isEditMode;
    editModeBtn.classList.toggle("is-active", isEditMode);
    editModeBtn.textContent = isEditMode ? "Done Editing" : "Edit Photos";
    editModeBtn.setAttribute("aria-pressed", String(isEditMode));
    editStrip.hidden = !isEditMode;
    renderCaseContent(projects[activeIndex]);
  }

  async function exportDataJs() {
    const payload = {
      studio: rawData.studio,
      projects
    };
    const fileText =
      "/* =========================================================\n" +
      "   Type & Tamarind — Minimal Portfolio & Structured Case Studies\n" +
      "   ========================================================= */\n\n" +
      "window.TT_PORTFOLIO = " +
      JSON.stringify(payload, null, 2) +
      ";\n";

    if (window.showSaveFilePicker) {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: "data.js",
          types: [{ description: "JavaScript", accept: { "application/javascript": [".js"] } }]
        });
        const writable = await handle.createWritable();
        await writable.write(fileText);
        await writable.close();
        showToast("Saved data.js");
        return;
      } catch (err) {
        if (err && err.name === "AbortError") return;
      }
    }

    const blob = new Blob([fileText], { type: "application/javascript" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "data.js";
    a.click();
    URL.revokeObjectURL(url);
    showToast("Downloaded updated data.js");
  }

  function openLightbox(src, caption) {
    lightboxImg.src = src;
    lightboxImg.alt = caption;
    lightboxCaption.textContent = caption;
    lightbox.hidden = false;
  }

  function closeLightbox() {
    lightbox.hidden = true;
    lightboxImg.src = "";
  }

  /* ---------------------------------------------------------
     Event Listeners
     --------------------------------------------------------- */
  filterTabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      activeFilter = tab.dataset.filter;
      filterTabs.forEach((t) => {
        const on = t === tab;
        t.classList.toggle("is-active", on);
        t.setAttribute("aria-selected", on ? "true" : "false");
      });
      renderGrid();
    });
  });

  editModeBtn.addEventListener("click", toggleEditMode);
  exportDataBtn.addEventListener("click", exportDataJs);
  resetProjectBtn.addEventListener("click", async () => {
    const def = DEFAULT_PROJECTS[activeIndex];
    delete overrides[def.id];
    projects[activeIndex] = JSON.parse(JSON.stringify(def));
    await persistOverrides();
    renderGrid();
    renderCaseContent(projects[activeIndex]);
    showToast(`Reset ${def.client} to default photos`);
  });

  photoFileInput.addEventListener("change", () => {
    handleFilesSelected(photoFileInput.files);
  });

  closeCaseBtn.addEventListener("click", closeCase);
  prevCaseBtn.addEventListener("click", () => stepCase(-1));
  nextCaseBtn.addEventListener("click", () => stepCase(1));
  footerPrevBtn.addEventListener("click", () => stepCase(-1));
  footerNextBtn.addEventListener("click", () => stepCase(1));

  lightboxClose.addEventListener("click", closeLightbox);
  lightbox.addEventListener("click", (e) => {
    if (e.target === lightbox) closeLightbox();
  });

  document.addEventListener("keydown", (e) => {
    if (!lightbox.hidden) {
      if (e.key === "Escape") closeLightbox();
      return;
    }
    if (!caseView.hidden && document.activeElement?.tagName !== "INPUT") {
      if (e.key === "Escape") closeCase();
      if (e.key === "ArrowLeft") stepCase(-1);
      if (e.key === "ArrowRight") stepCase(1);
    }
  });

  if (copyEmailBtn) {
    copyEmailBtn.addEventListener("click", async () => {
      const email = copyEmailBtn.dataset.email;
      try {
        await navigator.clipboard.writeText(email);
        showToast(`Copied ${email}`);
      } catch {
        showToast(email);
      }
    });
  }

  loadSavedProjects().then(() => {
    renderGrid();
    if (window.location.hash.startsWith("#project=")) {
      openCase(window.location.hash.replace("#project=", ""), false);
    }
  });
})();
