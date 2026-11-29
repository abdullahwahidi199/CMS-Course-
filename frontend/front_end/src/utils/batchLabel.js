export function formatBatchLabel(batchLike, fallback = "-") {
  if (!batchLike) return fallback;
  const courseName = batchLike.course_name || batchLike.course?.name || "";
  const batchName =
    batchLike.batch_name || batchLike.class_name || batchLike.name || "";

  if (courseName && batchName) return `${courseName} / ${batchName}`;
  return batchName || courseName || fallback;
}

export function formatStudentBatches(student, fallback = "-") {
  const enrollments = student?.current_enrollments || [];
  return enrollments.length ? enrollments.map((enrollment) => formatBatchLabel(enrollment)).join("; ") : fallback;
}
