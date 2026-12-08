/**
 * Injection tokens shared across the API. Kept as plain strings so tests can
 * override them with Test.createTestingModule(...).overrideProvider(...).
 */
export const APP_CONFIG = 'APP_CONFIG';
export const DATABASE = 'DATABASE';
export const OBJECT_STORAGE = 'OBJECT_STORAGE';
