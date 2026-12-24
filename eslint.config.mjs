import { defineConfig, globalIgnores } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";

export default defineConfig([
  globalIgnores([
    "main.js",
    "node_modules",
    ".cache",
    "release",
    "scripts",
    "test",
  ]),
  ...obsidianmd.configs.recommended,
]);
