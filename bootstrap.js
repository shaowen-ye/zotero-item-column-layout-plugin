var ItemColumnLayoutPlugin;

function log(msg) {
  Zotero.debug("Item Column Layout Optimizer: " + msg);
}

function install() {
  log("Installed");
}

async function startup({ id, version, rootURI }) {
  log(`Starting ${version}`);
  Services.scriptloader.loadSubScript(rootURI + "item-column-layout-plugin.js");
  ItemColumnLayoutPlugin.init({ id, version, rootURI });
  ItemColumnLayoutPlugin.addToAllWindows();
}

function onMainWindowLoad({ window }) {
  ItemColumnLayoutPlugin.addToWindow(window);
}

function onMainWindowUnload({ window }) {
  ItemColumnLayoutPlugin.removeFromWindow(window);
}

function shutdown() {
  log("Shutting down");
  if (ItemColumnLayoutPlugin) {
    ItemColumnLayoutPlugin.removeFromAllWindows();
    ItemColumnLayoutPlugin = undefined;
  }
}

function uninstall() {
  log("Uninstalled");
}
