import { Module } from '@nestjs/common';
import type { AppConfig } from '@assetnest/config';
import { APP_CONFIG, OBJECT_STORAGE } from '../common/tokens.js';
import { createObjectStorage, type ObjectStorage } from '../documents/storage.js';

/**
 * Single ObjectStorage provider ('local' filesystem or S3-compatible bucket)
 * shared by documents and exports. Selected by STORAGE_DRIVER at boot.
 */
@Module({
  providers: [
    {
      provide: OBJECT_STORAGE,
      useFactory: (config: AppConfig): ObjectStorage => createObjectStorage(config),
      inject: [APP_CONFIG],
    },
  ],
  exports: [OBJECT_STORAGE],
})
export class StorageModule {}
