-- Keep revisions advancing even when a previous API image is used after a
-- rollback. The database, rather than an individual writer, owns the counter.
ALTER TABLE tasks ADD COLUMN revision BIGINT NOT NULL DEFAULT 0;

CREATE FUNCTION increment_task_revision() RETURNS trigger AS $$
BEGIN
    NEW.revision := OLD.revision + 1;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER tasks_increment_revision
BEFORE UPDATE ON tasks
FOR EACH ROW EXECUTE FUNCTION increment_task_revision();
