export { ResidencyModule } from './residency.module';
export { ResidencyService } from './residency.service';
export { ResidencyGuard } from './residency.guard';
export { RESIDENCY_CONFIG, loadResidencyConfig } from './residency.config';
export type { ResidencyConfig } from './residency.config';
export { bucketForRegion, queueNameForRegion, servedHere } from './region-router';
