// A bounded, idempotent worker pass. Never removes legacy media objects: their lifecycle
// needs the existing message/avatar retention rules in addition to Cloud references.
export function collectCloudGarbage(db,storage,{time=Date.now(),trashDays=30,limit=100,dryRun=true}={}){
 if(!Number.isInteger(limit)||limit<1||limit>1000||!Number.isFinite(trashDays)||trashDays<1)throw Error('cloud_bad_gc_configuration');
 const result={expiredFiles:0,objects:0,dryRun};
 db.exec('BEGIN IMMEDIATE');
 try{
  const expired=db.prepare(`SELECT id FROM beyond_cloud_files WHERE deleted_at IS NOT NULL AND deleted_at<? AND NOT EXISTS(SELECT 1 FROM beyond_cloud_files child WHERE child.parent_id=beyond_cloud_files.id) LIMIT ?`).all(time-trashDays*86400000,limit);
  result.expiredFiles=expired.length;
  if(!dryRun)for(const file of expired)db.prepare('DELETE FROM beyond_cloud_files WHERE id=?').run(file.id);
  const objects=db.prepare(`SELECT * FROM beyond_cloud_objects o WHERE o.backend='cloud' AND o.created_at<?
    AND NOT EXISTS(SELECT 1 FROM beyond_cloud_files f WHERE f.object_id=o.id)
    AND NOT EXISTS(SELECT 1 FROM beyond_cloud_versions v WHERE v.object_id=o.id) LIMIT ?`).all(time-86400000,limit);
  result.objects=objects.length;
  if(!dryRun)for(const object of objects){storage.discard(object);db.prepare('DELETE FROM beyond_cloud_objects WHERE id=?').run(object.id);}
  db.exec('COMMIT');return result;
 }catch(error){db.exec('ROLLBACK');throw error;}
}
