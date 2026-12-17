# FastLog v2 — Analyseur de logs ArduPlane multi-profils VTOL

FastLog v2 remplace les seuils codés en dur de FastLog v1 par un cœur métier TypeScript pur, configurable par fichiers JSON validés et accompagné d’une interface hors-ligne à 5 écrans (**Analyse**, **Critères**, **Profils**, **Catalogue**, **Lots**).

## 1. Installation et commandes

Depuis `AerialLog/FastLog/v2` :

```powershell
npm install
npm run check         # typecheck (tsc --noEmit) + build (tsc) + vitest run
npm run typecheck     # vérification TypeScript stricte
npm run build         # compile src/ vers dist/ (requis par l'UI et le build Windows)
npm test              # suite unitaire Vitest
npm run migrate:v1    # régénère legacy-thresholds.json, metrics.json et les profils initiaux
npm run compare:v1    # compare FastLog v1 vs v2 sur un fichier .bin
```

L’interface s’exécute localement via `AerialLog/desktop_app.py` (port loopback `127.0.0.1`) ou via l’application Electron (`AerialLog/desktop/main.cjs`).

## 2. Architecture

- `config/` : configuration partagée (`sections.json`, `metrics.json`, `param-exclusions.json`, `legacy-thresholds.json`).
- `profiles/` : profils drones initiaux (`vtol_quad_can.json`, `vtol_octa_coax_can.json`).
- `src/` : cœur métier TypeScript strict sans dépendance DOM ni Electron :
  - `phases/` : détection ordonnée des repères MSG et fenêtres de sections (`PhaseDetector`).
  - `roles/` : résolution des rôles logiques (`RoleResolver`) et dérivation automatique depuis les paramètres (`deriveRolesFromParameters`).
  - `metrics/` : moteur d’évaluation (`runMetricEngine`), parseur de formules arithmétiques et fonctions `computed` (`legacy-computed.ts`).
  - `params/` : import `.param` / `.params` / `.bin` et comparaison numérique `float32`.
  - `export/` : sérialisation déterministe `.am`, `.csv`, `.json`.
  - `batch/` : traitement par lots sans DOM et générateur de fiche d’autorisation de vol.
  - `worker/` : exécution du décodage `JsDataflashParser`, de l’analyse et de l’extraction de séries Plotly dans un Web Worker.
  - `config/` : schémas JSON Ajv (`*.schema.json`), validateurs et `ConfigStore` / `BrowserConfigStore`.
- `ui/` + `index.html` + `app.js` : interface hors-ligne 5 onglets utilisant Plotly local (`../../modules/plotly.js/dist/plotly.min.js`).

## 3. Format des fichiers JSON

- **`config/sections.json`** (`src/config/sections.schema.json`) :
  - `computedMarkers` : repères calculés (`altitude_peak`).
  - `markers[]` : `{ id, text, occurrence: "first"|"last"|"all", after?, before? }`.
  - `sections[]` : `{ id, label, order, type: "markers"|"algorithm"|"params", amPrefix, flightMode?, condition?, start?, end?, algorithm?, sourceSection? }`.
- **`config/metrics.json`** (`src/config/metrics.schema.json`) :
  - Chaque métrique est définie une seule fois avec `{ id, label, amKey?, kind, sections[], unit?, scale?, decimals?, description? }`.
  - `kind: "simple"` : `{ source: { role, field } | { message, instance, field }, stat }`.
  - `kind: "group"` : ajoute `groupAgg: "avg" | "max" | "min" | "spread"`.
  - `kind: "formula"` : `{ expr }` sur d’autres métriques de la même section.
  - `kind: "computed"` : `{ fn }` référençant une fonction enregistrée dans `legacyComputedMetrics`.
- **`profiles/<id>.json`** (`src/config/profile.schema.json`) :
  - `{ id, name, description, frame: { vtolMotors, layout, qFrameClass }, firmware, version, changelog[], roles, sectionsEnabled[], markerOverrides, criteria[], referenceParams }`.
  - Un critère est identifié de manière unique par `(section, metric)` avec `min < max` (bornes strictes par défaut).

## 4. Ajouter une métrique `computed`

Les métriques `simple`, `group` et `formula` s’ajoutent directement dans l’onglet **Catalogue** (sans modifier le code). Pour ajouter une nouvelle métrique `computed` :

1. Implémenter une fonction `ComputedMetricFunction` (`(context: ComputedMetricContext) => MetricComputedValue`) dans `src/metrics/legacy-computed.ts` et l’enregistrer dans `legacyComputedMetrics` sous un nom `fn` unique.
2. Ajouter la définition `{ "id": "...", "kind": "computed", "fn": "...", "sections": [...] }` dans `config/metrics.json`.
3. Ajouter un test unitaire dans `tests/` puis lancer `npm run check`.
