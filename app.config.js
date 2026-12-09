const { mkdir, writeFile } = require("node:fs/promises");
const path = require("node:path");
const { AndroidConfig, withAndroidManifest, withDangerousMod } = require("expo/config-plugins");

const previewHttpOrigin = "http://172.16.6.209:3005";
const networkSecurityConfig = "android_preview_network_security_config";

module.exports = ({ config }) => {
  if (
    process.env.RITA_ANDROID_PREVIEW_HTTP !== "1" ||
    process.env.EAS_BUILD_PROFILE !== "preview" ||
    process.env.EAS_BUILD_PLATFORM !== "android" ||
    process.env.EXPO_PUBLIC_APP_BACKEND_BASE_URL !== previewHttpOrigin
  ) {
    return config;
  }

  config.extra = { ...config.extra, androidPreviewHttpOrigin: previewHttpOrigin };

  config = withAndroidManifest(config, (config) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(config.modResults);
    application.$["android:networkSecurityConfig"] = "@xml/" + networkSecurityConfig;
    return config;
  });

  return withDangerousMod(config, ["android", async (config) => {
    const resourceDir = path.join(config.modRequest.platformProjectRoot, "app", "src", "main", "res", "xml");
    const hostname = new URL(previewHttpOrigin).hostname;
    await mkdir(resourceDir, { recursive: true });
    await writeFile(path.join(resourceDir, networkSecurityConfig + ".xml"), `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="false" />
    <domain-config cleartextTrafficPermitted="true">
        <domain includeSubdomains="false">${hostname}</domain>
    </domain-config>
</network-security-config>
`, "utf8");
    return config;
  }]);
};
