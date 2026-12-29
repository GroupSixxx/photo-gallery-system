process.env.NODE_ENV ??= 'test';
process.env.LOG_LEVEL ??= 'error';
process.env.DATABASE_URL ??= 'postgresql://reporting_service:test@127.0.0.1:5436/reporting_db_test?schema=public';
process.env.JWT_SECRET ??= 'unit-test-jwt-secret-at-least-32-characters-long';
process.env.JWT_ISSUER ??= 'photo-gallery-auth';
process.env.JWT_AUDIENCE ??= 'photo-gallery-api';
process.env.RABBITMQ_URL ??= 'amqp://photo_gallery:test@127.0.0.1:5672';
