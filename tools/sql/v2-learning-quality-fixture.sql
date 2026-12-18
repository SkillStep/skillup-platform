-- Synthetic isolated SQL fixture only.
create table skills(id int,slug text);
create table learning_paths(id int,skill_id int);
create table learning_modules(id int,learning_path_id int);
create table v2x_runs(id int,user_id int,module_id int,bank_id int,state text,started_at timestamptz);
create table v2x_attempts(id int,run_id int,bank_id int,slot_id text,attempt_no int,points int,created_at timestamptz);
create table v2x_slots(bank_id int,slot_id text,response_type text,max_points int);
create table v2x_manual_reviews(attempt_id int);
insert into skills values(1,'synthetic-course'),(2,'small-course');
insert into learning_paths values(1,1),(2,2);
insert into learning_modules select n,1 from generate_series(1,6)n;
insert into learning_modules values(7,2);
insert into v2x_runs select n,n,1,1,'active',now()-interval '8 days' from generate_series(1,10)n;
insert into v2x_runs select 100+n,1,n,n,'passed',now()-interval '2 days' from generate_series(1,6)n;
insert into v2x_runs values(200,20,7,7,'active',now());
insert into v2x_slots values(1,'q','choice',10),(1,'w','written',25);
insert into v2x_attempts values(1,1,1,'q',1,0,now()-interval '8 days'),(2,1,1,'q',2,10,now()-interval '8 days'),(3,2,1,'q',1,10,now()-interval '1 day'),(4,2,1,'w',1,null,now()-interval '1 day');
insert into v2x_manual_reviews values(4);
