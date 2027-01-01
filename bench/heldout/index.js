// Heldout synthetic benchmark suite (24 independent scenarios across diverse systems and log formats).

import { webNetworkScenarios } from './web_network.js';
import { infraOpsScenarios } from './infra_ops.js';
import { dataSystemsScenarios } from './data_systems.js';
import { servicesBatchScenarios } from './services_batch.js';
import { devCiScenarios } from './dev_ci.js';
import { appsGamesScenarios } from './apps_games.js';

export const scenarios = [
  ...webNetworkScenarios,
  ...infraOpsScenarios,
  ...dataSystemsScenarios,
  ...servicesBatchScenarios,
  ...devCiScenarios,
  ...appsGamesScenarios,
];
