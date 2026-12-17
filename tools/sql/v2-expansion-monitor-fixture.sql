-- Disposable schema only, never execute against staging/production.
create table v2x_banks(id int primary key,state text,content_digest text);
create table v2x_releases(bank_id int primary key,publisher_id int,content_digest text,withdrawn_at timestamptz);
create table v2x_runs(id int primary key,bank_id int,user_id int,state text);
create table v2x_slots(bank_id int,slot_id text,response_type text);
create table v2x_attempts(id int primary key,run_id int,bank_id int,slot_id text,points int,created_at timestamptz);
create table v2x_manual_reviews(attempt_id int primary key,reviewed_at timestamptz);
create table v2x_reviewer_grants(bank_id int,reviewer_id int,granted_by int,revoked_at timestamptz,expires_at timestamptz);
create function v2_has_editorial_role(actor int, role_name text) returns boolean language sql immutable as $$
select (actor=100 and role_name='publisher') or (actor=200 and role_name='content_reviewer')
$$;
insert into v2x_banks values(1,'frozen','digest'),(2,'frozen','digest'),(3,'frozen','digest'),(4,'frozen','digest');
insert into v2x_releases values(1,100,'digest',null),(2,100,'digest',null),(3,100,'digest',now()),(4,100,'digest',null);
insert into v2x_runs values(1,1,10,'active'),(2,2,11,'active'),(3,3,12,'active'),(4,4,13,'superseded');
insert into v2x_slots values(1,'w','written'),(1,'c','choice'),(2,'w','written'),(3,'w','written'),(4,'w','written');
insert into v2x_reviewer_grants values(1,200,100,null,now()+interval '1 hour'),(2,200,100,null,now()-interval '1 hour');
insert into v2x_attempts values
(1,1,1,'w',null,now()-interval '25 hours'),
(2,2,2,'w',null,now()-interval '1 hour'),
(3,3,3,'w',null,now()-interval '2 hours'),
(4,4,4,'w',null,now()-interval '3 hours'),
(5,1,1,'w',null,now()-interval '2 hours'),
(6,1,1,'c',10,now()-interval '5 minutes');
insert into v2x_manual_reviews values(5,now()-interval '4 minutes');
