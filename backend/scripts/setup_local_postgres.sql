-- Run this in pgAdmin as a PostgreSQL superuser.
-- Replace the password below if your application credentials change.

DO $block$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ask4hr') THEN
    CREATE ROLE ask4hr LOGIN PASSWORD 'ask4hr';
  ELSE
    ALTER ROLE ask4hr WITH LOGIN PASSWORD 'ask4hr';
  END IF;
END
$block$;

SELECT 'CREATE DATABASE ask4hr OWNER ask4hr'
WHERE NOT EXISTS (
  SELECT FROM pg_database WHERE datname = 'ask4hr'
)\gexec

GRANT ALL PRIVILEGES ON DATABASE ask4hr TO ask4hr;
