-- Backups as a policy (DESIGN §9): any number of machines may each keep a
-- full copy of the backups. Every other data class keeps one machine.
DROP INDEX placement_machines_class;
CREATE UNIQUE INDEX placement_machines_class ON placement_machines(subject) WHERE subject LIKE 'class:%' AND subject != 'class:backups';
