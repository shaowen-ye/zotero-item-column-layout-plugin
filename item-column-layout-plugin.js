ItemColumnLayoutPlugin = {
  id: null,
  version: null,
  rootURI: null,
  initialized: false,
  windowStates: new WeakMap(),
  config: {
    menuID: "item-column-layout-plugin-menu",
    popupID: "item-column-layout-plugin-popup",
    separatorID: "item-column-layout-plugin-separator",
    prefAutoEnabled: "itemColumnLayout.autoEnabled",
    prefSavedLayout: "itemColumnLayout.savedLayout",
    prefOriginalLayout: "itemColumnLayout.originalLayout",
    prefLastPreset: "itemColumnLayout.lastPreset",
    prefElasticTitleEnabled: "itemColumnLayout.elasticTitleEnabled",
    menuLabel: "条目列宽布局",
    autoLabel: "自动保持标题优先布局",
    elasticTitleLabel: "Finder 式标题弹性列（实验）",
    titlePresetLabel: "应用标题优先布局",
    compactPresetLabel: "应用紧凑标题布局",
    balancedPresetLabel: "应用均衡信息布局",
    saveLabel: "保存当前布局",
    restoreSavedLabel: "恢复保存的布局",
    restoreOriginalLabel: "恢复首次安装前布局",
    resetDefaultLabel: "恢复 Zotero 默认列布局",
    alertTitle: "条目列宽布局",
    autoApplyDelay: 300,
    retryDelay: 800,
    maxRetries: 12
  },

  init({ id, version, rootURI }) {
    if (this.initialized) {
      return;
    }
    this.id = id;
    this.version = version;
    this.rootURI = rootURI;
    this.initialized = true;
  },

  log(message) {
    Zotero.debug(`Item Column Layout Optimizer: ${message}`);
  },

  addToAllWindows() {
    for (const window of Zotero.getMainWindows()) {
      if (!window.ZoteroPane) {
        continue;
      }
      this.addToWindow(window);
    }
  },

  removeFromAllWindows() {
    for (const window of Zotero.getMainWindows()) {
      if (!window.ZoteroPane) {
        continue;
      }
      this.removeFromWindow(window);
    }
  },

  addToWindow(window) {
    if (this.windowStates.has(window)) {
      return;
    }

    const document = window.document;
    const state = {
      separator: null,
      menu: null,
      popup: null,
      resizeHandler: null,
      originalChangeCollectionTreeRow: null,
      patchedItemsView: null,
      patchedVirtualizedTable: null,
      originalVirtualizedHandlers: null,
      retryCount: 0,
      applyTimer: null,
      isApplyingPreset: false
    };

    this.addToolsMenu(window, state);
    this.patchItemsViewWhenReady(window, state);
    this.addResizeHandler(window, state);
    this.windowStates.set(window, state);

    if (this.getAutoEnabled()) {
      this.scheduleAutoApply(window, state, "startup");
    }
  },

  removeFromWindow(window) {
    const state = this.windowStates.get(window);
    if (!state) {
      return;
    }

    if (state.applyTimer) {
      window.clearTimeout(state.applyTimer);
      state.applyTimer = null;
    }
    if (state.resizeHandler) {
      window.removeEventListener("resize", state.resizeHandler);
    }
    if (state.patchedItemsView && state.originalChangeCollectionTreeRow) {
      state.patchedItemsView.changeCollectionTreeRow = state.originalChangeCollectionTreeRow;
    }
    this.unpatchVirtualizedTable(state);
    if (state.menu) {
      state.menu.remove();
    }
    if (state.separator) {
      state.separator.remove();
    }

    this.windowStates.delete(window);
  },

  addToolsMenu(window, state) {
    const document = window.document;
    const toolsPopup = document.querySelector("#menu_ToolsPopup");
    if (!toolsPopup) {
      this.log("Tools menu popup was not found");
      return;
    }

    const separator = this.createXULElement(document, "menuseparator");
    separator.setAttribute("id", this.config.separatorID);

    const menu = this.createXULElement(document, "menu");
    menu.setAttribute("id", this.config.menuID);
    menu.setAttribute("label", this.config.menuLabel);

    const popup = this.createXULElement(document, "menupopup");
    popup.setAttribute("id", this.config.popupID);
    popup.addEventListener("popupshowing", () => this.rebuildMenu(window, state));
    menu.appendChild(popup);

    toolsPopup.appendChild(separator);
    toolsPopup.appendChild(menu);

    state.separator = separator;
    state.menu = menu;
    state.popup = popup;
  },

  rebuildMenu(window, state) {
    this.clearElement(state.popup);

    const ready = Boolean(this.getItemTree(window));
    const autoItem = this.createMenuItem(window, this.config.autoLabel, async () => {
      const nextValue = !this.getAutoEnabled();
      this.setBoolPref(this.config.prefAutoEnabled, nextValue);
      if (nextValue) {
        await this.applyPreset(window, "title", { saveOriginal: true });
      }
    });
    autoItem.setAttribute("type", "checkbox");
    if (this.getAutoEnabled()) {
      autoItem.setAttribute("checked", "true");
    }
    state.popup.appendChild(autoItem);

    const elasticItem = this.createMenuItem(window, this.config.elasticTitleLabel, async () => {
      const nextValue = !this.getElasticTitleEnabled();
      this.setBoolPref(this.config.prefElasticTitleEnabled, nextValue);
      if (nextValue) {
        await this.applyPreset(window, this.getStringPref(this.config.prefLastPreset, "title"), { saveOriginal: true });
      } else {
        await this.releaseElasticTitleMode(window);
      }
    });
    elasticItem.setAttribute("type", "checkbox");
    if (this.getElasticTitleEnabled()) {
      elasticItem.setAttribute("checked", "true");
    }
    elasticItem.disabled = !ready;
    state.popup.appendChild(elasticItem);

    state.popup.appendChild(this.createSeparator(window));

    const titleItem = this.createMenuItem(window, this.config.titlePresetLabel, () => {
      this.applyPreset(window, "title", { saveOriginal: true, showAlert: true });
    });
    titleItem.disabled = !ready;
    state.popup.appendChild(titleItem);

    const compactItem = this.createMenuItem(window, this.config.compactPresetLabel, () => {
      this.applyPreset(window, "compact", { saveOriginal: true, showAlert: true });
    });
    compactItem.disabled = !ready;
    state.popup.appendChild(compactItem);

    const balancedItem = this.createMenuItem(window, this.config.balancedPresetLabel, () => {
      this.applyPreset(window, "balanced", { saveOriginal: true, showAlert: true });
    });
    balancedItem.disabled = !ready;
    state.popup.appendChild(balancedItem);

    state.popup.appendChild(this.createSeparator(window));

    const saveItem = this.createMenuItem(window, this.config.saveLabel, () => this.saveCurrentLayout(window));
    saveItem.disabled = !ready;
    state.popup.appendChild(saveItem);

    const restoreSavedItem = this.createMenuItem(window, this.config.restoreSavedLabel, () => this.restoreStoredLayout(window, this.config.prefSavedLayout, "保存的布局"));
    restoreSavedItem.disabled = !ready || !this.hasPrefValue(this.config.prefSavedLayout);
    state.popup.appendChild(restoreSavedItem);

    const restoreOriginalItem = this.createMenuItem(window, this.config.restoreOriginalLabel, () => this.restoreStoredLayout(window, this.config.prefOriginalLayout, "首次安装前布局"));
    restoreOriginalItem.disabled = !ready || !this.hasPrefValue(this.config.prefOriginalLayout);
    state.popup.appendChild(restoreOriginalItem);

    const resetItem = this.createMenuItem(window, this.config.resetDefaultLabel, () => this.restoreZoteroDefaults(window));
    resetItem.disabled = !ready;
    state.popup.appendChild(resetItem);
  },

  addResizeHandler(window, state) {
    state.resizeHandler = () => {
      if (!this.getAutoEnabled()) {
        return;
      }
      this.scheduleAutoApply(window, state, "window resize");
    };
    window.addEventListener("resize", state.resizeHandler);
  },

  patchItemsViewWhenReady(window, state) {
    const itemTree = this.getItemTree(window);
    if (!itemTree || typeof itemTree.changeCollectionTreeRow !== "function") {
      if (state.retryCount < this.config.maxRetries) {
        state.retryCount++;
        window.setTimeout(() => this.patchItemsViewWhenReady(window, state), this.config.retryDelay);
      }
      return;
    }
    if (state.patchedItemsView === itemTree) {
      return;
    }

    const plugin = this;
    const original = itemTree.changeCollectionTreeRow;
    state.patchedItemsView = itemTree;
    state.originalChangeCollectionTreeRow = original;
    itemTree.changeCollectionTreeRow = async function (...args) {
      const result = await original.apply(this, args);
      plugin.patchVirtualizedTable(window, state, plugin.getItemTree(window));
      if (plugin.getAutoEnabled()) {
        plugin.scheduleAutoApply(window, state, "collection change");
      }
      return result;
    };
    this.patchVirtualizedTable(window, state, itemTree);
    if (this.getAutoEnabled()) {
      this.scheduleAutoApply(window, state, "item tree ready");
    }
  },

  patchVirtualizedTable(window, state, itemTree) {
    const vt = itemTree && itemTree.tree;
    if (!vt || state.patchedVirtualizedTable === vt) {
      return;
    }
    this.unpatchVirtualizedTable(state);

    const plugin = this;
    const originalHandlers = {
      handleResizerDragStop: vt._handleResizerDragStop,
      handleColumnDragStop: vt._handleColumnDragStop,
      resetColumns: vt._resetColumns
    };

    if (typeof originalHandlers.handleResizerDragStop === "function") {
      vt._handleResizerDragStop = function (...args) {
        const result = originalHandlers.handleResizerDragStop.apply(this, args);
        plugin.afterColumnInteraction(window, state, "column resize");
        return result;
      };
    }

    if (typeof originalHandlers.handleColumnDragStop === "function") {
      vt._handleColumnDragStop = function (...args) {
        const result = originalHandlers.handleColumnDragStop.apply(this, args);
        plugin.afterColumnInteraction(window, state, "column drag");
        return result;
      };
    }

    if (typeof originalHandlers.resetColumns === "function") {
      vt._resetColumns = async function (...args) {
        const result = await originalHandlers.resetColumns.apply(this, args);
        plugin.afterColumnInteraction(window, state, "column reset");
        return result;
      };
    }

    state.patchedVirtualizedTable = vt;
    state.originalVirtualizedHandlers = originalHandlers;
    if (typeof vt.forceUpdate === "function") {
      window.setTimeout(() => vt.forceUpdate(), 0);
    }
  },

  unpatchVirtualizedTable(state) {
    if (!state || !state.patchedVirtualizedTable || !state.originalVirtualizedHandlers) {
      return;
    }
    const vt = state.patchedVirtualizedTable;
    const handlers = state.originalVirtualizedHandlers;
    if (handlers.handleResizerDragStop) {
      vt._handleResizerDragStop = handlers.handleResizerDragStop;
    }
    if (handlers.handleColumnDragStop) {
      vt._handleColumnDragStop = handlers.handleColumnDragStop;
    }
    if (handlers.resetColumns) {
      vt._resetColumns = handlers.resetColumns;
    }
    state.patchedVirtualizedTable = null;
    state.originalVirtualizedHandlers = null;
  },

  afterColumnInteraction(window, state, reason) {
    if (!state) {
      return;
    }
    if (state && state.isApplyingPreset) {
      return;
    }
    if (!this.getAutoEnabled() || !this.getElasticTitleEnabled()) {
      return;
    }
    this.scheduleAutoApply(window, state, reason);
  },

  scheduleAutoApply(window, state, reason) {
    if (state.applyTimer) {
      window.clearTimeout(state.applyTimer);
    }
    state.applyTimer = window.setTimeout(() => {
      state.applyTimer = null;
      this.applyPreset(window, this.getStringPref(this.config.prefLastPreset, "title"), {
        saveOriginal: true,
        showAlert: false,
        reason
      });
    }, this.config.autoApplyDelay);
  },

  async applyPreset(window, presetID, options = {}) {
    const itemTree = await this.waitForItemTree(window);
    if (!itemTree) {
      if (options.showAlert) {
        Zotero.alert(window, this.config.alertTitle, "当前条目列表尚未加载，无法调整列宽。");
      }
      return false;
    }

    const state = this.windowStates.get(window);
    if (state) {
      state.isApplyingPreset = true;
    }

    try {
      if (options.saveOriginal) {
        this.ensureOriginalLayout(window, itemTree);
      }

      if (presetID === "compact") {
        await this.applyHiddenPrefs(itemTree, this.getCompactHiddenMap(itemTree));
      }

      const layout = this.calculateLayout(window, itemTree, presetID);
      if (!layout || !Object.keys(layout.widths).length) {
        if (options.showAlert) {
          Zotero.alert(window, this.config.alertTitle, "没有找到可调整的可见列。");
        }
        return false;
      }

      const vt = itemTree.tree;
      this.patchVirtualizedTable(window, state || {}, itemTree);
      if (this.getElasticTitleEnabled()) {
        this.applyElasticTitleMode(itemTree, layout);
      }
      vt._columns.onResize(layout.widths, true);
      if (typeof vt.rerender === "function") {
        vt.rerender();
      } else if (typeof vt.invalidate === "function") {
        vt.invalidate();
      }
      this.setStringPref(this.config.prefLastPreset, presetID);
      if (options.showAlert) {
        Zotero.alert(window, this.config.alertTitle, `已应用：${this.getPresetName(presetID)}。`);
      }
      return true;
    } catch (error) {
      this.log(`Unable to apply layout: ${error}`);
      if (options.showAlert) {
        Zotero.alert(window, this.config.alertTitle, `调整列宽失败：${error && error.message ? error.message : String(error)}`);
      }
      return false;
    } finally {
      if (state) {
        state.isApplyingPreset = false;
      }
    }
  },

  calculateLayout(window, itemTree, presetID) {
    const vt = itemTree.tree;
    if (!vt || typeof vt._getColumns !== "function" || !vt._columns || typeof vt._columns.onResize !== "function") {
      return null;
    }

    const columns = vt._getColumns();
    const visibleColumns = columns.filter((column) => !column.hidden);
    const titleColumn = visibleColumns.find((column) => column.dataKey === "title")
      || visibleColumns.find((column) => column.primary)
      || visibleColumns[0];
    if (!titleColumn) {
      return null;
    }

    const containerWidth = this.getItemTreeWidth(window, itemTree);
    const fixedColumns = visibleColumns.filter((column) => column.dataKey !== titleColumn.dataKey);
    const preset = this.getPresetConfig(presetID);
    const widths = {};

    let otherWidthTotal = 0;
    for (const column of fixedColumns) {
      const target = this.getTargetColumnWidth(column, presetID);
      widths[column.dataKey] = target;
      otherWidthTotal += target;
    }

    const available = Math.max(480, containerWidth - 8);
    let titleWidth = Math.max(preset.titleMin, available - otherWidthTotal);

    if (titleWidth + otherWidthTotal > available) {
      const overflow = titleWidth + otherWidthTotal - available;
      this.shrinkColumns(widths, fixedColumns, overflow);
      otherWidthTotal = Object.entries(widths)
        .filter(([dataKey]) => dataKey !== titleColumn.dataKey)
        .reduce((sum, [, width]) => sum + width, 0);
      titleWidth = Math.max(preset.titleFloor, available - otherWidthTotal);
    }

    if (titleWidth + otherWidthTotal > available) {
      titleWidth = Math.max(preset.titleFloor, Math.floor(available * preset.titleRatio));
    }

    widths[titleColumn.dataKey] = titleWidth;

    return {
      presetID,
      titleDataKey: titleColumn.dataKey,
      widths,
      containerWidth: available
    };
  },

  applyElasticTitleMode(itemTree, layout) {
    const vt = itemTree && itemTree.tree;
    if (!vt || !layout || !layout.titleDataKey || !vt._columns) {
      return;
    }
    const columns = vt._getColumns();
    for (const column of columns) {
      this.rememberRuntimeColumnState(column);
      if (column.hidden) {
        continue;
      }
      if (column.dataKey === layout.titleDataKey) {
        column.staticWidth = false;
        column.fixedWidth = false;
        column.minWidth = Math.max(160, Number(column.__itemColumnLayoutOriginal?.minWidth) || 30);
        this.clearColumnFlexLock(vt, column.dataKey);
        continue;
      }
      const width = layout.widths[column.dataKey] || Number(column.width) || this.getTargetColumnWidth(column, layout.presetID);
      column.staticWidth = true;
      column.width = width;
      column.minWidth = width;
      column.originalMinWidth = width;
      column.originalWidth = width;
    }
  },

  rememberRuntimeColumnState(column) {
    if (column.__itemColumnLayoutOriginal) {
      return;
    }
    column.__itemColumnLayoutOriginal = {
      staticWidth: column.staticWidth,
      fixedWidth: column.fixedWidth,
      minWidth: column.minWidth,
      originalMinWidth: column.originalMinWidth,
      originalWidth: column.originalWidth
    };
  },

  async releaseElasticTitleMode(window) {
    const itemTree = await this.waitForItemTree(window);
    if (!itemTree || !itemTree.tree || !itemTree.tree._columns) {
      return;
    }
    const vt = itemTree.tree;
    const widths = {};
    for (const column of vt._getColumns()) {
      const original = column.__itemColumnLayoutOriginal;
      if (original) {
        column.staticWidth = original.staticWidth;
        column.fixedWidth = original.fixedWidth;
        column.minWidth = original.minWidth;
        column.originalMinWidth = original.originalMinWidth;
        column.originalWidth = original.originalWidth;
        delete column.__itemColumnLayoutOriginal;
      }
      this.clearColumnFlexLock(vt, column.dataKey);
      if (!column.hidden && column.width) {
        widths[column.dataKey] = column.width;
      }
    }
    if (Object.keys(widths).length) {
      vt._columns.onResize(widths, true);
    }
    this.refreshVirtualizedTable(vt);
  },

  clearAllColumnFlexLocks(itemTree) {
    const vt = itemTree && itemTree.tree;
    if (!vt || !vt._columns || typeof vt._getColumns !== "function") {
      return;
    }
    for (const column of vt._getColumns()) {
      this.clearColumnFlexLock(vt, column.dataKey);
    }
    this.refreshVirtualizedTable(vt);
  },

  refreshVirtualizedTable(vt) {
    if (!vt) {
      return;
    }
    if (typeof vt.rerender === "function") {
      vt.rerender();
    } else if (typeof vt.invalidate === "function") {
      vt.invalidate();
    }
  },

  clearColumnFlexLock(vt, dataKey) {
    try {
      if (!vt || !vt._columns || !vt._columns._stylesheet || !vt._columns._columnStyleMap) {
        return;
      }
      const escapedDataKey = typeof CSS !== "undefined" && CSS.escape
        ? CSS.escape(dataKey)
        : String(dataKey).replace(/[^a-zA-Z0-9_-]/g, "\\$&");
      const styleIndex = vt._columns._columnStyleMap[escapedDataKey];
      if (typeof styleIndex !== "number") {
        return;
      }
      const rule = vt._columns._stylesheet.sheet.cssRules[styleIndex];
      if (!rule || !rule.style) {
        return;
      }
      rule.style.removeProperty("flex");
      rule.style.removeProperty("min-width");
      rule.style.removeProperty("max-width");
    } catch (error) {
      this.log(`Unable to clear flex lock for ${dataKey}: ${error}`);
    }
  },

  shrinkColumns(widths, columns, overflow) {
    let remainingOverflow = overflow;
    const shrinkable = columns
      .map((column) => ({
        column,
        minWidth: this.getMinimumColumnWidth(column),
        currentWidth: widths[column.dataKey] || this.getTargetColumnWidth(column, "title")
      }))
      .filter((entry) => entry.currentWidth > entry.minWidth);

    while (remainingOverflow > 0 && shrinkable.length) {
      const share = Math.ceil(remainingOverflow / shrinkable.length);
      for (let i = shrinkable.length - 1; i >= 0; i--) {
        const entry = shrinkable[i];
        const reduction = Math.min(share, entry.currentWidth - entry.minWidth);
        entry.currentWidth -= reduction;
        widths[entry.column.dataKey] = entry.currentWidth;
        remainingOverflow -= reduction;
        if (entry.currentWidth <= entry.minWidth) {
          shrinkable.splice(i, 1);
        }
        if (remainingOverflow <= 0) {
          break;
        }
      }
    }
  },

  getPresetConfig(presetID) {
    if (presetID === "balanced") {
      return {
        titleMin: 360,
        titleFloor: 260,
        titleRatio: 0.42
      };
    }
    if (presetID === "compact") {
      return {
        titleMin: 560,
        titleFloor: 360,
        titleRatio: 0.62
      };
    }
    return {
      titleMin: 520,
      titleFloor: 320,
      titleRatio: 0.58
    };
  },

  getPresetName(presetID) {
    if (presetID === "compact") {
      return "紧凑标题布局";
    }
    if (presetID === "balanced") {
      return "均衡信息布局";
    }
    return "标题优先布局";
  },

  getTargetColumnWidth(column, presetID) {
    const key = column.dataKey;
    const base = {
      hasAttachment: 42,
      itemType: 46,
      firstCreator: 112,
      creator: 112,
      year: 66,
      date: 96,
      publicationTitle: 150,
      publisher: 136,
      dateAdded: 152,
      dateModified: 152,
      numNotes: 58,
      numAttachments: 58,
      addToCitation: 54,
      inPublications: 54,
      citationCount: 92,
      citations: 92,
      impactFactor: 98,
      DOI: 160,
      url: 160,
      tags: 120
    };

    const lowerKey = String(key).toLowerCase();
    let width = base[key] || base[lowerKey] || 116;
    if (lowerKey.includes("citation") || lowerKey.includes("cited")) {
      width = 92;
    }
    if (lowerKey.includes("impact") || lowerKey.includes("factor")) {
      width = 100;
    }
    if (lowerKey.includes("star") || lowerKey.includes("rating")) {
      width = 70;
    }
    if (column.iconLabel || column.fixedWidth) {
      width = Math.min(width, Number(column.width) || 52);
    }
    if (column.staticWidth) {
      width = Math.min(width, Number(column.width) || width);
    }
    if (presetID === "balanced") {
      width = Math.round(width * 1.12);
    }
    if (presetID === "compact") {
      width = Math.round(width * 0.9);
    }
    return Math.max(this.getMinimumColumnWidth(column), width);
  },

  getMinimumColumnWidth(column) {
    if (column.iconLabel || column.fixedWidth) {
      return Math.max(34, Number(column.minWidth) || 34);
    }
    const key = String(column.dataKey).toLowerCase();
    if (key === "year") {
      return 58;
    }
    if (key === "firstcreator" || key === "creator") {
      return 88;
    }
    if (key.includes("citation") || key.includes("impact")) {
      return 76;
    }
    return Math.max(52, Number(column.minWidth) || 52);
  },

  getCompactHiddenMap(itemTree) {
    const columns = this.getColumns(itemTree);
    const keep = new Set([
      "hasAttachment",
      "title",
      "firstCreator",
      "year",
      "publicationTitle",
      "dateAdded",
      "citationCount",
      "citations",
      "impactFactor"
    ]);
    const hideLowPriority = new Set([
      "itemType",
      "date",
      "publisher",
      "journalAbbreviation",
      "language",
      "accessDate",
      "libraryCatalog",
      "callNumber",
      "rights",
      "dateModified",
      "archive",
      "archiveLocation",
      "place",
      "volume",
      "edition",
      "number",
      "pages",
      "series",
      "seriesTitle",
      "seriesText",
      "seriesNumber",
      "url",
      "DOI",
      "abstractNote",
      "shortTitle"
    ]);
    const hiddenMap = {};
    for (const column of columns) {
      const key = column.dataKey;
      const lowerKey = String(key).toLowerCase();
      if (keep.has(key) || lowerKey.includes("citation") || lowerKey.includes("impact") || lowerKey.includes("star")) {
        hiddenMap[key] = false;
      } else if (hideLowPriority.has(key)) {
        hiddenMap[key] = true;
      }
    }
    return hiddenMap;
  },

  async applyHiddenPrefs(itemTree, hiddenMap) {
    if (!hiddenMap || !Object.keys(hiddenMap).length) {
      return;
    }
    const prefs = Object.assign({}, this.getColumnPrefs(itemTree));
    for (const [dataKey, hidden] of Object.entries(hiddenMap)) {
      prefs[dataKey] = Object.assign({}, prefs[dataKey] || {}, { hidden });
    }
    itemTree._columnPrefs = prefs;
    if (typeof itemTree._writeColumnPrefsToFile === "function") {
      await itemTree._writeColumnPrefsToFile(true);
    }
    itemTree._columnsId = null;
    if (typeof itemTree._resetColumns === "function") {
      await itemTree._resetColumns();
    }
  },

  saveCurrentLayout(window) {
    const itemTree = this.getItemTree(window);
    if (!itemTree) {
      Zotero.alert(window, this.config.alertTitle, "当前条目列表尚未加载，无法保存布局。");
      return;
    }
    const layout = this.captureLayout(itemTree);
    if (!layout.columns.length) {
      Zotero.alert(window, this.config.alertTitle, "没有找到可保存的列布局。");
      return;
    }
    this.setJSONPref(this.config.prefSavedLayout, layout);
    Zotero.alert(window, this.config.alertTitle, "已保存当前列宽、显示状态和列顺序。");
  },

  ensureOriginalLayout(window, itemTree) {
    if (this.hasPrefValue(this.config.prefOriginalLayout)) {
      return;
    }
    const layout = this.captureLayout(itemTree);
    if (layout.columns.length) {
      this.setJSONPref(this.config.prefOriginalLayout, layout);
    }
  },

  async restoreStoredLayout(window, prefKey, label) {
    const itemTree = await this.waitForItemTree(window);
    if (!itemTree) {
      Zotero.alert(window, this.config.alertTitle, "当前条目列表尚未加载，无法恢复布局。");
      return;
    }
    const layout = this.getJSONPref(prefKey, null);
    if (!layout || !Array.isArray(layout.columns)) {
      Zotero.alert(window, this.config.alertTitle, `没有找到${label}。`);
      return;
    }
    await this.applyCapturedLayout(window, itemTree, layout);
    Zotero.alert(window, this.config.alertTitle, `已恢复${label}。`);
  },

  async applyCapturedLayout(window, itemTree, layout) {
    const prefs = Object.assign({}, this.getColumnPrefs(itemTree));
    const widths = {};
    for (const columnInfo of layout.columns) {
      if (!columnInfo || !columnInfo.dataKey) {
        continue;
      }
      prefs[columnInfo.dataKey] = Object.assign({}, prefs[columnInfo.dataKey] || {});
      for (const key of ["hidden", "ordinal", "sortDirection"]) {
        if (key in columnInfo) {
          prefs[columnInfo.dataKey][key] = columnInfo[key];
        }
      }
      if ("width" in columnInfo && !columnInfo.hidden) {
        prefs[columnInfo.dataKey].width = columnInfo.width;
        widths[columnInfo.dataKey] = columnInfo.width;
      }
    }

    itemTree._columnPrefs = prefs;
    if (typeof itemTree._writeColumnPrefsToFile === "function") {
      await itemTree._writeColumnPrefsToFile(true);
    }
    itemTree._columnsId = null;
    if (typeof itemTree._resetColumns === "function") {
      await itemTree._resetColumns();
    }
    const currentItemTree = this.getItemTree(window);
    if (currentItemTree && currentItemTree.tree && currentItemTree.tree._columns) {
      this.clearAllColumnFlexLocks(currentItemTree);
      currentItemTree.tree._columns.onResize(widths, true);
      this.refreshVirtualizedTable(currentItemTree.tree);
    }
  },

  async restoreZoteroDefaults(window) {
    const itemTree = await this.waitForItemTree(window);
    if (!itemTree) {
      Zotero.alert(window, this.config.alertTitle, "当前条目列表尚未加载，无法恢复默认布局。");
      return;
    }
    const confirmed = window.confirm("这会清除当前视图的列宽、列顺序和列显示偏好，并关闭自动标题优先布局和 Finder 式标题弹性列。是否继续？");
    if (!confirmed) {
      return;
    }
    this.setBoolPref(this.config.prefAutoEnabled, false);
    this.setBoolPref(this.config.prefElasticTitleEnabled, false);
    itemTree._columnPrefs = {};
    if (typeof itemTree._writeColumnPrefsToFile === "function") {
      await itemTree._writeColumnPrefsToFile(true);
    }
    itemTree._columnsId = null;
    if (typeof itemTree._resetColumns === "function") {
      await itemTree._resetColumns();
    }
    this.clearAllColumnFlexLocks(this.getItemTree(window) || itemTree);
    Zotero.alert(window, this.config.alertTitle, "已恢复 Zotero 默认列布局。");
  },

  captureLayout(itemTree) {
    const columns = this.getColumns(itemTree);
    return {
      pluginVersion: this.version,
      capturedAt: new Date().toISOString(),
      itemTreeID: itemTree.id || "main",
      columns: columns.map((column) => ({
        dataKey: column.dataKey,
        width: Number(column.width) || undefined,
        hidden: Boolean(column.hidden),
        ordinal: Number(column.ordinal) || 0,
        sortDirection: column.sortDirection
      }))
    };
  },

  getColumns(itemTree) {
    try {
      if (itemTree && itemTree.tree && typeof itemTree.tree._getColumns === "function") {
        return itemTree.tree._getColumns();
      }
      if (itemTree && typeof itemTree._getColumns === "function") {
        return itemTree._getColumns();
      }
    } catch (error) {
      this.log(`Unable to read item tree columns: ${error}`);
    }
    return [];
  },

  getColumnPrefs(itemTree) {
    try {
      if (itemTree && typeof itemTree._getColumnPrefs === "function") {
        return itemTree._getColumnPrefs() || {};
      }
    } catch (error) {
      this.log(`Unable to read column prefs: ${error}`);
    }
    return {};
  },

  getItemTree(window) {
    const itemTree = window.ZoteroPane && window.ZoteroPane.itemsView;
    if (!itemTree || !itemTree.tree || !itemTree.tree._columns) {
      return null;
    }
    return itemTree;
  },

  async waitForItemTree(window) {
    const itemTree = window.ZoteroPane && window.ZoteroPane.itemsView;
    if (!itemTree) {
      return null;
    }
    try {
      if (typeof itemTree.waitForLoad === "function") {
        await itemTree.waitForLoad();
      }
    } catch (error) {
      this.log(`Unable to wait for item tree load: ${error}`);
    }
    return this.getItemTree(window);
  },

  getItemTreeWidth(window, itemTree) {
    const document = window.document;
    const tableID = itemTree.id || "item-tree-main";
    const table = document.getElementById(tableID)
      || document.querySelector("#zotero-items-tree .virtualized-table")
      || document.querySelector("#zotero-items-pane .virtualized-table");
    const header = table && table.querySelector(".virtualized-table-header");
    const container = header || table || document.querySelector("#zotero-items-pane");
    if (!container) {
      return 1200;
    }
    const rect = container.getBoundingClientRect();
    return Math.max(640, Math.floor(rect.width));
  },

  createXULElement(document, tagName) {
    if (typeof document.createXULElement === "function") {
      return document.createXULElement(tagName);
    }
    return document.createElement(tagName);
  },

  createMenuItem(window, label, command) {
    const item = this.createXULElement(window.document, "menuitem");
    item.setAttribute("label", label);
    item.addEventListener("command", (event) => {
      event.stopPropagation();
      command();
    });
    return item;
  },

  createSeparator(window) {
    return this.createXULElement(window.document, "menuseparator");
  },

  clearElement(element) {
    while (element.firstChild) {
      element.firstChild.remove();
    }
  },

  getAutoEnabled() {
    return this.getBoolPref(this.config.prefAutoEnabled, true);
  },

  getElasticTitleEnabled() {
    return this.getBoolPref(this.config.prefElasticTitleEnabled, true);
  },

  hasPrefValue(prefKey) {
    try {
      return typeof Zotero.Prefs.prefHasUserValue === "function" && Zotero.Prefs.prefHasUserValue(prefKey);
    } catch (error) {
      return false;
    }
  },

  getBoolPref(prefKey, fallbackValue) {
    try {
      if (typeof Zotero.Prefs.prefHasUserValue === "function" && !Zotero.Prefs.prefHasUserValue(prefKey)) {
        return fallbackValue;
      }
      const value = Zotero.Prefs.get(prefKey);
      if (typeof value === "boolean") {
        return value;
      }
      if (typeof value === "string") {
        return value === "true";
      }
      return fallbackValue;
    } catch (error) {
      this.log(`Unable to read boolean pref ${prefKey}: ${error}`);
      return fallbackValue;
    }
  },

  setBoolPref(prefKey, value) {
    try {
      Zotero.Prefs.set(prefKey, Boolean(value));
    } catch (error) {
      this.log(`Unable to save boolean pref ${prefKey}: ${error}`);
    }
  },

  getStringPref(prefKey, fallbackValue) {
    try {
      if (typeof Zotero.Prefs.prefHasUserValue === "function" && !Zotero.Prefs.prefHasUserValue(prefKey)) {
        return fallbackValue;
      }
      const value = Zotero.Prefs.get(prefKey);
      return typeof value === "string" && value ? value : fallbackValue;
    } catch (error) {
      this.log(`Unable to read string pref ${prefKey}: ${error}`);
      return fallbackValue;
    }
  },

  setStringPref(prefKey, value) {
    try {
      Zotero.Prefs.set(prefKey, String(value));
    } catch (error) {
      this.log(`Unable to save string pref ${prefKey}: ${error}`);
    }
  },

  getJSONPref(prefKey, fallbackValue) {
    try {
      if (typeof Zotero.Prefs.prefHasUserValue === "function" && !Zotero.Prefs.prefHasUserValue(prefKey)) {
        return fallbackValue;
      }
      const raw = Zotero.Prefs.get(prefKey);
      if (!raw) {
        return fallbackValue;
      }
      return JSON.parse(raw);
    } catch (error) {
      this.log(`Unable to read JSON pref ${prefKey}: ${error}`);
      return fallbackValue;
    }
  },

  setJSONPref(prefKey, value) {
    try {
      Zotero.Prefs.set(prefKey, JSON.stringify(value));
    } catch (error) {
      this.log(`Unable to save JSON pref ${prefKey}: ${error}`);
    }
  }
};
