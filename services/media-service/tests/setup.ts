// Ensure tests always have deterministic safe defaults before importing config.
process.env.NODE_ENV ??= 'test';
process.env.LOG_LEVEL ??= 'error';
process.env.DATABASE_URL ??= 'postgresql://media_service:test_password@127.0.0.1:5436/media_db_test?schema=public';
process.env.JWT_SECRET ??= 'unit-test-jwt-secret-at-least-32-characters-long';
process.env.JWT_ISSUER ??= 'photo-gallery-auth';
process.env.JWT_AUDIENCE ??= 'photo-gallery-api';
process.env.INTERNAL_CALLBACK_TOKEN ??= 'unit-test-internal-callback-token-32-chars-min';
process.env.MINIO_ENDPOINT ??= 'http://127.0.0.1:9000';
process.env.MINIO_REGION ??= 'us-east-1';
process.env.MINIO_BUCKET ??= 'photo-gallery';
process.env.MINIO_ACCESS_KEY ??= 'media_service_test';
process.env.MINIO_SECRET_KEY ??= 'media_service_test_secret';
process.env.RABBITMQ_URL ??= 'amqp://photo_gallery:test_password@127.0.0.1:5672';
process.env.RABBITMQ_EXCHANGE ??= 'media.events.test';
