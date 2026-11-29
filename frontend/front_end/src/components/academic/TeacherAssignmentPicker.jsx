import { useId } from "react";

export default function TeacherAssignmentPicker({ teachers = [], value = [], onChange, disabled = false }) {
  const helpId = useId();
  const selectedIds = new Set(value.map(String));
  const options = teachers.filter((teacher) =>
    (teacher.is_active !== false && !teacher.is_archived) || selectedIds.has(String(teacher.id)),
  );

  const toggleTeacher = (id, checked) => {
    onChange(checked ? [...value, id] : value.filter((selectedId) => String(selectedId) !== String(id)));
  };

  return (
    <fieldset disabled={disabled} aria-describedby={helpId} className="min-w-0 text-sm">
      <legend className="mb-1 font-medium text-gray-700">Teachers</legend>
      <p id={helpId} className="mb-2 text-xs text-gray-500">Select one or more teachers for this batch.</p>
      <div className="max-h-40 overflow-y-auto rounded-md border border-gray-200 divide-y divide-gray-100">
        {options.length ? options.map((teacher) => (
          <label key={teacher.id} className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-cyan-50">
            <input
              type="checkbox"
              checked={selectedIds.has(String(teacher.id))}
              onChange={(event) => toggleTeacher(teacher.id, event.target.checked)}
              className="h-4 w-4 shrink-0 accent-cyan-700"
            />
            <span className="min-w-0 break-words text-gray-700">
              {teacher.full_name || teacher.name || teacher.username || `Teacher ${teacher.id}`}
              {teacher.is_active === false || teacher.is_archived ? <span className="ml-2 text-xs text-gray-500">(Inactive)</span> : null}
            </span>
          </label>
        )) : <p className="px-3 py-3 text-gray-500">No active teachers available.</p>}
      </div>
      <p role="status" className="mt-1 text-xs text-gray-500">{selectedIds.size} {selectedIds.size === 1 ? "teacher" : "teachers"} selected</p>
    </fieldset>
  );
}
