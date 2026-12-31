const fs = require('fs');
const path = require('path');
const {
  AndroidConfig,
  createRunOncePlugin,
  withAndroidManifest,
  withDangerousMod,
  withStringsXml,
} = require('expo/config-plugins');

const ACCESSIBILITY_SERVICE_NAME =
  'expo.modules.guardianblocker.GuardianAccessibilityService';
const QUICK_TILE_SERVICE_NAME =
  'expo.modules.guardianblocker.FocusQuickTileService';
const DEVICE_ADMIN_RECEIVER_NAME =
  'expo.modules.guardianblocker.SoberDeviceAdminReceiver';

const REQUIRED_PERMISSIONS = [
  { name: 'android.permission.SYSTEM_ALERT_WINDOW' },
  {
    name: 'android.permission.PACKAGE_USAGE_STATS',
    toolsIgnore: 'ProtectedPermissions',
  },
  { name: 'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS' },
  {
    name: 'android.permission.QUERY_ALL_PACKAGES',
    toolsIgnore: 'QueryAllPackagesPermission',
  },
  { name: 'android.permission.POST_NOTIFICATIONS' },
];

const ACCESSIBILITY_SERVICE_CONFIG_XML = `<?xml version="1.0" encoding="utf-8"?>
<accessibility-service xmlns:android="http://schemas.android.com/apk/res/android"
    android:accessibilityEventTypes="typeWindowStateChanged|typeWindowContentChanged|typeViewScrolled"
    android:accessibilityFeedbackType="feedbackGeneric"
    android:accessibilityFlags="flagDefault|flagReportViewIds|flagRetrieveInteractiveWindows|flagIncludeNotImportantViews"
    android:canRetrieveWindowContent="true"
    android:description="@string/accessibility_service_description"
    android:notificationTimeout="50"
    android:settingsActivity="com.sober.app.MainActivity" />
`;

const DEVICE_ADMIN_XML = `<?xml version="1.0" encoding="utf-8"?>
<device-admin>
    <uses-policies />
</device-admin>
`;

/**
 * Adds a uses-permission element if not already present in AndroidManifest.xml.
 */
function ensureManifestPermission(manifestRoot, { name, toolsIgnore }) {
  if (!Array.isArray(manifestRoot['uses-permission'])) {
    manifestRoot['uses-permission'] = [];
  }

  const existing = manifestRoot['uses-permission'].find(
    (entry) => entry.$ && entry.$['android:name'] === name
  );

  if (existing) {
    if (toolsIgnore) {
      existing.$['tools:ignore'] = toolsIgnore;
    }
    return;
  }

  const attrs = { 'android:name': name };
  if (toolsIgnore) {
    attrs['tools:ignore'] = toolsIgnore;
  }
  manifestRoot['uses-permission'].push({ $: attrs });
}

/**
 * Registers GuardianAccessibilityService inside the Android <application> tag.
 */
function ensureAccessibilityService(application) {
  if (!Array.isArray(application.service)) {
    application.service = [];
  }

  const alreadyRegistered = application.service.some(
    (service) => service.$ && service.$['android:name'] === ACCESSIBILITY_SERVICE_NAME
  );

  if (alreadyRegistered) {
    return;
  }

  application.service.push({
    $: {
      'android:name': ACCESSIBILITY_SERVICE_NAME,
      'android:label': '@string/accessibility_service_label',
      'android:permission': 'android.permission.BIND_ACCESSIBILITY_SERVICE',
      'android:exported': 'true',
    },
    'intent-filter': [
      {
        action: [
          {
            $: {
              'android:name': 'android.accessibilityservice.AccessibilityService',
            },
          },
        ],
      },
    ],
    'meta-data': [
      {
        $: {
          'android:name': 'android.accessibilityservice',
          'android:resource': '@xml/accessibility_service_config',
        },
      },
    ],
  });
}

/**
 * Registers FocusQuickTileService so users can toggle a 25m focus session from Android Quick Settings.
 */
function ensureQuickTileService(application) {
  if (!Array.isArray(application.service)) {
    application.service = [];
  }

  const alreadyRegistered = application.service.some(
    (service) => service.$ && service.$['android:name'] === QUICK_TILE_SERVICE_NAME
  );

  if (alreadyRegistered) {
    return;
  }

  application.service.push({
    $: {
      'android:name': QUICK_TILE_SERVICE_NAME,
      'android:label': '@string/quick_tile_label',
      'android:icon': '@mipmap/ic_launcher_monochrome',
      'android:permission': 'android.permission.BIND_QUICK_SETTINGS_TILE',
      'android:exported': 'true',
    },
    'intent-filter': [
      {
        action: [
          {
            $: {
              'android:name': 'android.service.quicksettings.action.QS_TILE',
            },
          },
        ],
      },
    ],
  });
}

/**
 * Registers SoberDeviceAdminReceiver for optional OS-level uninstall protection.
 */
function ensureDeviceAdminReceiver(application) {
  if (!Array.isArray(application.receiver)) {
    application.receiver = [];
  }

  const alreadyRegistered = application.receiver.some(
    (receiver) => receiver.$ && receiver.$['android:name'] === DEVICE_ADMIN_RECEIVER_NAME
  );

  if (alreadyRegistered) {
    return;
  }

  application.receiver.push({
    $: {
      'android:name': DEVICE_ADMIN_RECEIVER_NAME,
      'android:label': '@string/device_admin_label',
      'android:description': '@string/device_admin_description',
      'android:permission': 'android.permission.BIND_DEVICE_ADMIN',
      'android:exported': 'true',
    },
    'meta-data': [
      {
        $: {
          'android:name': 'android.app.device_admin',
          'android:resource': '@xml/sober_device_admin',
        },
      },
    ],
    'intent-filter': [
      {
        action: [
          {
            $: {
              'android:name': 'android.app.action.DEVICE_ADMIN_ENABLED',
            },
          },
        ],
      },
    ],
  });
}

const withGuardianManifest = (config) =>
  withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults.manifest;
    if (!manifest.$) {
      manifest.$ = {};
    }
    if (!manifest.$['xmlns:tools']) {
      manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';
    }

    for (const permission of REQUIRED_PERMISSIONS) {
      ensureManifestPermission(manifest, permission);
    }

    const mainApplication = AndroidConfig.Manifest.getMainApplicationOrThrow(
      modConfig.modResults
    );
    ensureAccessibilityService(mainApplication);
    ensureQuickTileService(mainApplication);
    ensureDeviceAdminReceiver(mainApplication);

    return modConfig;
  });

const withGuardianStrings = (config) =>
  withStringsXml(config, (modConfig) => {
    modConfig.modResults = AndroidConfig.Strings.setStringItem(
      [
        {
          $: { name: 'accessibility_service_label', translatable: 'false' },
          _: 'Sober Blocker',
        },
        {
          $: { name: 'quick_tile_label', translatable: 'false' },
          _: 'Sober Focus',
        },
        {
          $: { name: 'device_admin_label', translatable: 'false' },
          _: 'Sober Uninstall Lock',
        },
        {
          $: { name: 'device_admin_description', translatable: 'false' },
          _: 'Optional tamper protection that prevents accidental uninstallation of Sober during active Focus Sessions.',
        },
        {
          $: { name: 'accessibility_service_description', translatable: 'false' },
          _: 'Monitors foreground app packages and supported browser address bars locally on-device to enforce focus blocks and display the native overlay. Zero data leaves this device.',
        },
      ],
      modConfig.modResults
    );
    return modConfig;
  });

const withGuardianAccessibilityXml = (config) =>
  withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const xmlDir = path.join(
        modConfig.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'res',
        'xml'
      );
      await fs.promises.mkdir(xmlDir, { recursive: true });
      await fs.promises.writeFile(
        path.join(xmlDir, 'accessibility_service_config.xml'),
        ACCESSIBILITY_SERVICE_CONFIG_XML,
        'utf8'
      );
      await fs.promises.writeFile(
        path.join(xmlDir, 'sober_device_admin.xml'),
        DEVICE_ADMIN_XML,
        'utf8'
      );
      return modConfig;
    },
  ]);

const withGuardianAndroid = (config) => {
  let updated = withGuardianManifest(config);
  updated = withGuardianStrings(updated);
  updated = withGuardianAccessibilityXml(updated);
  return updated;
};

module.exports = createRunOncePlugin(
  withGuardianAndroid,
  'with-guardian-android',
  '1.0.0'
);
