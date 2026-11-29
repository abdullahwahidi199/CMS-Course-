import { useCallback, useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { Pencil, Trash2, Save, XCircle } from "lucide-react";
import instance from "../api/axiosInstance";
import TeacherAssignmentPicker from "./academic/TeacherAssignmentPicker";
import ToastMessage from "./shared/ToastMessage.jsx";
import { formatApiError } from "../utils/apiErrors";
import CalendarDatePicker from "./shared/CalendarDatePicker";
import { useCalendar } from "../hooks/useCalendar";
import { parseDate } from "../utils/calendar";

function IndividaulClass() {
  const { id } = useParams();
  const calendar = useCalendar("batches");
  const [cls, setClass] = useState(null);
  const navigate = useNavigate();
  const [editFormDisplay, setEditFormDisplay] = useState(false);
  const [selectedRoomId, setSelectedRoomId] = useState("");
  const [rooms, setRooms] = useState([]);
  const [teachers, setTeachers] = useState([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const fetchClass = useCallback(async () => {
    try {
      const response = await instance.get(`/classes/${id}/`);
      setClass({
        ...response.data,
        startDate: parseDate(response.data.startDate, response.data.calendar_type || "gregorian"),
        endDate: parseDate(response.data.endDate, response.data.calendar_type || "gregorian"),
      });
      setSelectedRoomId(response.data.roomOfClass || "");
    } catch (error) {
      console.error(error);
    }
  }, [id]);

  const fetchRooms = useCallback(async () => {
    try {
      const response = await instance.get("/rooms/");
      setRooms(Array.isArray(response.data) ? response.data : response.data.results || []);
    } catch (error) {
      console.error(error.message);
    }
  }, []);

  useEffect(() => {
    fetchClass();
    fetchRooms();
    instance.get("/teachers/").then((response) => {
      setTeachers(Array.isArray(response.data) ? response.data : response.data.results || []);
    }).catch((failure) => setError(formatApiError(failure, "Could not load teachers.")));
  }, [fetchClass, fetchRooms]);

  const handleDelete = async () => {
    try {
      await instance.delete(`/classes/${id}/`);
      navigate(-1);
    } catch (error) {
      console.error(error.message);
    }
  };

  const handleChange = (e) => {
    setClass((prev) => ({
      ...prev,
      [e.target.name]: e.target.value,
    }));
  };

  const updateClass = async () => {
    setSaving(true);
    setError("");
    const payload = {
      name: cls.name || "",
      subjects: cls.subjects || "",
      startDate: cls.startDate || "",
      endDate: cls.endDate || "",
      start_time: cls.start_time || null,
      end_time: cls.end_time || null,
      teachers: cls.teachers || [],
      roomOfClass: selectedRoomId ? Number(selectedRoomId) : null,
    };

    try {
      await instance.patch(`/classes/${id}/`, payload);
      navigate(-1);
    } catch (error) {
      setError(formatApiError(error, "Could not save batch."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="ClassWholeContainer">
        {cls ? (
          <div className="rounded shadow-lg p-4 sm:p-5 flex flex-col">
            <div className="flex justify-between items-center">
              <div className="space-y-3 text-sm md:text-base">
                <h2>Name</h2>
                <h2>subjects</h2>
                <h2>start date</h2>
                <h2>end date</h2>
                <h2>Start time</h2>
                <h2>End time</h2>
                <h2>Room</h2>
                <h2>Teachers</h2>
              </div>
              <div className="space-y-3 text-sm md:text-base">
                <h2>{cls.name}</h2>
                <h2>{cls.subjects}</h2>
                <h2>{calendar.formatDate(cls.startDate)}</h2>
                <h2>{calendar.formatDate(cls.endDate)}</h2>
                <h2>{cls.start_time}</h2>
                <h2>{cls.end_time}</h2>
                <h2>{cls.roomOfClass_details?.name || "No room assigned"}</h2>
                <h2>{cls.teachers_details?.map((teacher) => teacher.full_name || teacher.name).join(", ") || "No teachers assigned"}</h2>
              </div>
            </div>
            <div className="inline-flex gap-2 space-x-4">
              <button
                onClick={() =>
                  window.confirm("Are you sure you want to delete the class?")
                    ? handleDelete()
                    : navigate("/admin/dashboard/classes")
                }
                className="mt-6 inline-flex items-center gap-2 bg-red-500 hover:bg-red-600 text-white px-4 py-2 rounded shadow"
              >
                <Trash2 size={16} /> Delete
              </button>
              <button
                onClick={() => setEditFormDisplay(!editFormDisplay)}
                className="mt-6 inline-flex items-center gap-2 bg-blue-500 hover:bg-blue-600 text-white px-4 py-2 rounded shadow "
              >
                <Pencil size={16} /> Edit
              </button>
              <button
                onClick={() => navigate("/admin/dashboard/classes")}
                className="inline-flex items-center gap-2 bg-gray-500 hover:bg-gray-600 text-white rounded shadow px-4 py-2 mt-6"
              >
                <XCircle size={16} /> Cancel
              </button>
            </div>
          </div>
        ) : (
          <h2>loading</h2>
        )}
        {editFormDisplay && (
          <div className="fixed bg-gray-300 inset-0 z-50 flex justify-center items-center">
            <div className="max-h-[90vh] w-full max-w-2xl space-y-6 overflow-y-auto rounded-2xl border border-gray-200 bg-white p-6 shadow-lg">
              <h2 className="text-2xl font-bold text-center mb-4">
                Edit Class
              </h2>
              {error ? <ToastMessage message={error} type="error" /> : null}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="flex flex-col">
                  <label className="mb-1 text-sm font-medium text-gray-700">
                    Name
                  </label>
                  <input
                    name="name"
                    type="text"
                    placeholder={cls.name}
                    value={cls.name || ""}
                    onChange={handleChange}
                    className="w-full p-2 border rounded-lg focus:ouline-none focus:ringe-2 focus:ring-blue-400"
                  />
                </div>
                <div className="flex flex-col">
                  <label className="mb-1 text-sm font-medium text-gray-700">
                    Subjects
                  </label>
                  <input
                    name="subjects"
                    type="number"
                    placeholder={cls.subjects}
                    value={cls.subjects || ""}
                    onChange={handleChange}
                    className="w-full p-2 border rounded-lg focus:ouline-none focus:ringe-2 focus:ring-blue-400"
                  />
                </div>
                <div className="flex flex-col">
                  <label className="mb-1 text-sm font-medium text-gray-700">
                    Start date
                  </label>
                  <CalendarDatePicker
                    module="batches"
                    locale="en"
                    aria-label="Batch start date"
                    name="startDate"
                    value={cls.startDate || ""}
                    onChange={(value) => setClass((current) => ({ ...current, startDate: value }))}
                  />
                </div>
                <div className="flex flex-col ">
                  <label className="mb-1 text-sm font-medium text-gray-700">
                    End date
                  </label>
                  <CalendarDatePicker
                    module="batches"
                    locale="en"
                    aria-label="Batch end date"
                    name="endDate"
                    value={cls.endDate || ""}
                    onChange={(value) => setClass((current) => ({ ...current, endDate: value }))}
                  />
                </div>
                <div className="flex flex-col">
                  <label className="mb-1 text-sm font-medium text-gray-700">
                    Start time
                  </label>
                  <input
                    name="start_time"
                    type="time"
                    placeholder={cls.start_time}
                    value={cls.start_time || ""}
                    onChange={handleChange}
                    className="w-full p-2 border rounded-lg focus:ouline-none focus:ringe-2 focus:ring-blue-400"
                  />
                </div>
                <div className="flex flex-col ">
                  <label className="mb-1 text-sm font-medium text-gray-700">
                    End Time
                  </label>
                  <input
                    name="end_time"
                    type="time"
                    placeholder={cls.end_time}
                    value={cls.end_time || ""}
                    onChange={handleChange}
                    className="w-full p-2 border rounded-lg focus:ouline-none focus:ringe-2 focus:ring-blue-400"
                  />
                </div>
                <div className="flex flex-col ">
                  <label className="mb-1 text-sm font-medium text-gray-700">
                    Room
                  </label>
                  <select
                    value={selectedRoomId || ""}
                    onChange={(e) => setSelectedRoomId(e.target.value)}
                  >
                    <option value="">Select Room</option>
                    {rooms.map((room) => (
                      <option key={room.id} value={room.id}>
                        {room.name}
                      </option>
                    ))}
                  </select>
                </div>
                <TeacherAssignmentPicker
                  teachers={teachers}
                  value={cls.teachers || []}
                  onChange={(ids) => setClass((current) => ({ ...current, teachers: ids }))}
                  disabled={saving}
                />
              </div>

              <div className="inline-flex items-center gap-3">
                <button
                  onClick={updateClass}
                  disabled={saving}
                  className="disabled:opacity-60 bg-blue-600 hover:bg-blue-700 text-white px-6 py-2 rounded shadow flex justify-between items-center transition-colors duration-200 gap-2"
                >
                  <Save size={16} />
                  {saving ? "Saving..." : "Save"}
                </button>
                <button
                  onClick={() => navigate(-1)}
                  className="bg-gray-600 hover:bg-gray-700 text-white px-6 py-2 rounded shadow flex justify-between items-center transition-colors duration-200 gap-2"
                >
                  <XCircle size={16} />
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
export default IndividaulClass;
