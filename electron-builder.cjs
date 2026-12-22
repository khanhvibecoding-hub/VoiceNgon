const target = process.env.VOICE_NGON_PACKAGE_TARGET || `${process.platform}-${process.arch}`;
const supportedTargets = new Set(["darwin-arm64"]);

if (!supportedTargets.has(target)) {
  throw new Error(`VOICE_NGON_PACKAGE_TARGET không được hỗ trợ: ${target}`);
}

const runtimeResource = (name) => ({
  from: `vendor/${name}/${target}`,
  to: `runtime/${name}/${target}`,
  filter: ["**/*"],
});

const modelResource = (name) => ({
  from: `vendor/${name}/models`,
  to: `runtime/${name}/models`,
  filter: ["**/*"],
});

module.exports = {
  appId: "com.voicengon.app",
  productName: "VoiceNgon",
  icon: "assets/voice-ngon-icon.png",
  asar: true,
  asarUnpack: [
    "server/**/*",
    "shared/**/*",
    // The API entrypoint runs from app.asar.unpacked. Keep its npm dependency
    // tree beside it so Node's ESM resolver can load packages such as dotenv.
    "node_modules/**/*",
  ],
  directories: {
    output: "release",
  },
  files: [
    "assets/**/*",
    "dist/**/*",
    "electron/**/*",
    "server/**/*",
    "shared/**/*",
    "package.json",
    "!data/**/*",
    "!python/**/*",
    "!scripts/**/*",
    "!src/**/*",
    "!vendor/**/*",
    "!build/**/*",
  ],
  extraResources: [
    {
      from: "assets/resource-manifest.json",
      to: "resource-manifest.json",
    },
    runtimeResource("whisper"),
    modelResource("whisper"),
    runtimeResource("omnivoice"),
    modelResource("omnivoice"),
    {
      from: "data",
      to: "seed-data",
      filter: [
        "voices.json",
        "pronunciations.json",
        "pronunciation-libraries.json",
        "voice-assets/**/*",
        "voice-prompts/**/*",
      ],
    },
  ],
  mac: {
    // VoiceNgon ships an Apple Silicon build only for the MLX/Metal engine.
    target: [{ target: "dmg", arch: ["arm64"] }],
    icon: "assets/voice-ngon-icon.icns",
    category: "public.app-category.utilities",
    identity: null,
    artifactName: "VoiceNgon-${version}-${arch}.${ext}",
  },
};
