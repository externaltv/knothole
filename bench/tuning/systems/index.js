import { webInfraScenarios } from './web-infra.js';
import { serviceScenarios } from './services.js';
import { dataMlScenarios } from './data-ml.js';
import { buildClientScenarios } from './build-client.js';

export const scenarios = [
  ...webInfraScenarios,
  ...serviceScenarios,
  ...dataMlScenarios,
  ...buildClientScenarios,
];
