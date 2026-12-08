import { Module } from '@nestjs/common';
import { PoliciesModule } from '../policies/policies.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { ExportsController } from './exports.controller.js';
import { ExportsService } from './exports.service.js';
import { ScheduledExportsController } from './scheduled-exports.controller.js';
import { ScheduledExportsService } from './scheduled-exports.service.js';

@Module({
  imports: [PoliciesModule, StorageModule],
  controllers: [ExportsController, ScheduledExportsController],
  providers: [ExportsService, ScheduledExportsService],
  exports: [ExportsService],
})
export class ExportsModule {}
