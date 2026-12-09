from rest_framework import serializers
from django.utils import timezone
from django.db.models import Sum
from django.core.exceptions import ValidationError as ModelValidationError
from .models import Students,Teachers,Events,Classes,Attendance,AttendanceSession,Staff,Expenses,ExpenseCategory,Budget,RecurringExpense,ExpenseHistory,RoomOfClass,User,Marks
from .models import Course, Enrollment, Role
from .models import Assignment,PromotionHistory,Submission,Tenant
from .services.student_service import create_student, update_student
from .services.teacher_service import create_teacher, update_teacher
from .services.enrollment_service import validate_enrollment
from .student_eligibility import is_active_enrollment
from .shamsi import CalendarModelSerializer, ShamsiDateField, tenant_calendar_settings
from .student_eligibility import active_enrollment_q, active_student_q, is_active_student



class TenantSerializer(CalendarModelSerializer):
    calendar_settings = serializers.SerializerMethodField()
    subscription_status = serializers.SerializerMethodField()
    remaining_days = serializers.SerializerMethodField()

    class Meta:
        model = Tenant
        fields = "__all__"

    def get_calendar_settings(self, obj):
        return tenant_calendar_settings(obj)

    def _remaining_days(self, obj):
        if not obj.subscription_expiry:
            return None
        return (obj.subscription_expiry - timezone.localdate()).days

    def get_remaining_days(self, obj):
        return self._remaining_days(obj)

    def get_subscription_status(self, obj):
        remaining_days = self._remaining_days(obj)
        if remaining_days is None:
            return "active"
        if remaining_days < 0:
            return "expired"
        if remaining_days <= 7:
            return "expiring_soon"
        return "active"


class SuperAdminTenantSerializer(serializers.ModelSerializer):
    subscription_status = serializers.SerializerMethodField()
    remaining_days = serializers.SerializerMethodField()

    class Meta:
        model = Tenant
        fields = [
            "id",
            "name",
            "public_slug",
            "public_site_enabled",
            "logo",
            "phone",
            "email",
            "address",
            "is_active",
            "subscription_expiry",
            "subscription_price",
            "subscription_notes",
            "notification_settings",
            "created_at",
            "subscription_status",
            "remaining_days",
        ]

    def _remaining_days(self, obj):
        if not obj.subscription_expiry:
            return None
        return (obj.subscription_expiry - timezone.localdate()).days

    def get_remaining_days(self, obj):
        return self._remaining_days(obj)

    def get_subscription_status(self, obj):
        remaining_days = self._remaining_days(obj)
        if remaining_days is None:
            return "active"
        if remaining_days < 0:
            return "expired"
        if remaining_days <= 7:
            return "expiring_soon"
        return "active"
class AttendanceSerializer(CalendarModelSerializer):
    calendar_module = "attendance"
    student_name = serializers.CharField(source="student.name", read_only=True)
    student_number = serializers.CharField(source="student.formatted_student_number", read_only=True)
    guardian_name = serializers.CharField(source="student.f_name", read_only=True)
    course_name = serializers.CharField(source="course.name", read_only=True)
    batch_name = serializers.CharField(source="class_fk.name", read_only=True)
    teacher_name = serializers.CharField(source="teacher.full_name", read_only=True)
    marked_by_username = serializers.CharField(source="marked_by.username", read_only=True)

    class Meta:
        model=Attendance
        fields='__all__'
        read_only_fields = ['tenant', 'is_marked', 'is_locked', 'marked_by', 'approved_by']


class AttendanceRecordListSerializer(CalendarModelSerializer):
    calendar_module = "attendance"
    student_name = serializers.CharField(source="student.name", read_only=True)
    student_number = serializers.CharField(source="student.formatted_student_number", read_only=True)
    guardian_name = serializers.CharField(source="student.f_name", read_only=True)

    class Meta:
        model = Attendance
        fields = [
            "id",
            "student_name",
            "student_number",
            "guardian_name",
            "date",
            "status",
            "is_present",
            "is_marked",
            "check_in_time",
            "check_out_time",
            "remarks",
            "reason_for_absence",
            "is_locked",
        ]


class AttendanceSessionSerializer(CalendarModelSerializer):
    calendar_module = "attendance"
    course_name = serializers.CharField(source="course.name", read_only=True)
    batch_name = serializers.CharField(source="batch.name", read_only=True)
    teacher_name = serializers.CharField(source="teacher.full_name", read_only=True)
    records = AttendanceRecordListSerializer(many=True, read_only=True)
    present_count = serializers.SerializerMethodField()
    absent_count = serializers.SerializerMethodField()
    late_count = serializers.SerializerMethodField()
    leave_count = serializers.SerializerMethodField()
    attendance_percentage = serializers.SerializerMethodField()

    class Meta:
        model=AttendanceSession
        fields='__all__'
        read_only_fields=["tenant","status","created_by","approved_by","approved_at","created_at","updated_at"]

    def _records(self, obj):
        return [row for row in obj.records.all() if row.is_marked]

    def get_present_count(self, obj):
        return sum(row.status == Attendance.Status.PRESENT for row in self._records(obj))

    def get_absent_count(self, obj):
        return sum(row.status == Attendance.Status.ABSENT for row in self._records(obj))

    def get_late_count(self, obj):
        return sum(row.status == Attendance.Status.LATE for row in self._records(obj))

    def get_leave_count(self, obj):
        return sum(row.status in [Attendance.Status.EXCUSED, Attendance.Status.SICK_LEAVE] for row in self._records(obj))

    def get_attendance_percentage(self, obj):
        rows = [row for row in self._records(obj) if row.status != Attendance.Status.HOLIDAY]
        attended = sum(row.status in [Attendance.Status.PRESENT, Attendance.Status.LATE, Attendance.Status.EXCUSED] for row in rows)
        return round(attended / len(rows) * 100, 2) if rows else 0


class AttendanceSessionListSerializer(CalendarModelSerializer):
    calendar_module = "attendance"
    course_name = serializers.CharField(source="course.name", read_only=True)
    batch_name = serializers.CharField(source="batch.name", read_only=True)
    teacher_name = serializers.CharField(source="teacher.full_name", read_only=True)
    present_count = serializers.IntegerField(read_only=True)
    absent_count = serializers.IntegerField(read_only=True)
    late_count = serializers.IntegerField(read_only=True)
    leave_count = serializers.IntegerField(read_only=True)
    total_count = serializers.IntegerField(read_only=True)
    unmarked_count = serializers.IntegerField(read_only=True)
    attendance_percentage = serializers.SerializerMethodField()

    class Meta:
        model = AttendanceSession
        fields = [
            "id",
            "course",
            "course_name",
            "batch",
            "batch_name",
            "teacher",
            "teacher_name",
            "date",
            "start_time",
            "end_time",
            "session_topic",
            "status",
            "total_count",
            "unmarked_count",
            "present_count",
            "absent_count",
            "late_count",
            "leave_count",
            "attendance_percentage",
        ]

    def get_attendance_percentage(self, obj):
        total = (
            getattr(obj, "present_count", 0)
            + getattr(obj, "absent_count", 0)
            + getattr(obj, "late_count", 0)
            + getattr(obj, "leave_count", 0)
        )
        attended = (
            getattr(obj, "present_count", 0)
            + getattr(obj, "late_count", 0)
            + getattr(obj, "excused_count", 0)
        )
        return round((attended / total) * 100, 2) if total else 0


class AttendanceMarkRecordSerializer(serializers.Serializer):
    id = serializers.IntegerField(min_value=1)
    status = serializers.ChoiceField(choices=[Attendance.Status.PRESENT, Attendance.Status.ABSENT, Attendance.Status.LATE, Attendance.Status.HOLIDAY])
    check_in_time = serializers.TimeField(required=False, allow_null=True)
    check_out_time = serializers.TimeField(required=False, allow_null=True)
    remarks = serializers.CharField(required=False, allow_blank=True)
    reason_for_absence = serializers.CharField(required=False, allow_blank=True)


class AttendanceMarkSerializer(serializers.Serializer):
    records = AttendanceMarkRecordSerializer(many=True, allow_empty=False)

    def validate_records(self, rows):
        ids = [row["id"] for row in rows]
        if len(ids) != len(set(ids)):
            raise serializers.ValidationError("A student can only appear once in a save request.")
        return rows


class MarksSerializer(CalendarModelSerializer):
    calendar_module = "exams"
    batch = serializers.IntegerField(source="enrollment.batch_id", read_only=True, default=None)
    batch_name = serializers.CharField(source="enrollment.batch.name", read_only=True, default="")
    course_name = serializers.CharField(source="enrollment.course.name", read_only=True, default="")

    class Meta:
        model = Marks
        fields = "__all__"
        read_only_fields = ["tenant", "created_at"]
        validators = []

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        request = self.context.get("request")
        if request:
            self.fields["student"].queryset = Students.objects.filter(tenant=request.user.tenant)
            self.fields["enrollment"].queryset = Enrollment.objects.filter(tenant=request.user.tenant).select_related("student__user", "batch", "course")

    def validate(self, attrs):
        student = attrs.get("student", getattr(self.instance, "student", None))
        enrollment = attrs.get("enrollment", getattr(self.instance, "enrollment", None))
        if not is_active_student(student):
            raise serializers.ValidationError({"student": "Marks can only be recorded for active students."})
        if not enrollment:
            candidates = student.enrollments.filter(active_enrollment_q()).select_related("batch", "course")
            class_name = attrs.get("className", getattr(self.instance, "className", None))
            if class_name:
                candidates = candidates.filter(batch__name=class_name)
            matches = list(candidates[:2])
            if len(matches) != 1:
                raise serializers.ValidationError({"enrollment": "Select the student's batch enrollment for these marks."})
            enrollment = matches[0]
        if enrollment.student_id != student.pk:
            raise serializers.ValidationError({"enrollment": "Enrollment must belong to the selected student."})
        if not is_active_enrollment(enrollment):
            raise serializers.ValidationError({"enrollment": "Marks require an active student enrollment."})
        if self.instance and self.instance.enrollment_id and self.instance.enrollment_id != enrollment.pk:
            raise serializers.ValidationError({"enrollment": "Existing marks cannot be moved to another enrollment."})
        request = self.context.get("request")
        if request and request.user.role_id and request.user.role.slug == "teacher":
            if not enrollment.batch.teachers.filter(user=request.user).exists():
                raise serializers.ValidationError({"enrollment": "You are not assigned to this batch."})
        obtained = attrs.get("marks_obtained", getattr(self.instance, "marks_obtained", 0))
        maximum = attrs.get("total_marks", getattr(self.instance, "total_marks", 0))
        if maximum <= 0 or obtained < 0 or obtained > maximum:
            raise serializers.ValidationError({"marks_obtained": "Marks must be between zero and a positive total."})
        duplicates = Marks.objects.filter(enrollment=enrollment, exam_type=attrs.get("exam_type", getattr(self.instance, "exam_type", None)))
        if self.instance:
            duplicates = duplicates.exclude(pk=self.instance.pk)
        if duplicates.exists():
            raise serializers.ValidationError({"exam_type": "Marks already exist for this enrollment and exam type. Edit that record."})
        attrs["enrollment"] = enrollment
        attrs["className"] = enrollment.batch.name
        return attrs


class SubmissionSerializer(CalendarModelSerializer):
    calendar_module = "assessments"
    class Meta:
        model = Submission
        fields = "__all__"

    def validate_student(self, student):
        if not is_active_student(student):
            raise serializers.ValidationError("Assignments can only be graded for active students.")
        return student

class AssignmentSerializer(CalendarModelSerializer):
    calendar_module = "assessments"
    submissions = serializers.SerializerMethodField()

    class Meta:
        model = Assignment
        fields = "__all__"
        read_only_fields = ("created_at", "created_by")

    def get_submissions(self, obj):
        submissions = getattr(obj, "active_submissions", None)
        if submissions is None:
            submissions = obj.submissions.filter(active_student_q("student"))
        return SubmissionSerializer(submissions, many=True, context=self.context).data

class secondClassMiniSerializer(CalendarModelSerializer):
    class Meta:
        model=Classes
        fields='__all__'
class RoomMiniSerializer(CalendarModelSerializer):
    # classes=secondClassMiniSerializer(many=True,read_only=True)
    class Meta:
        model=RoomOfClass
        fields='__all__'
       

class ClassesMiniSerialiser(CalendarModelSerializer):
    calendar_module = "batches"
    # # student=StudentsSerializer(many=True,read_only=True)
    roomOfClass = serializers.PrimaryKeyRelatedField(
        queryset=RoomOfClass.objects.all(), required=False, allow_null=True
    )
    roomOfClass_details = RoomMiniSerializer(
        source='roomOfClass', read_only=True
    )

    class Meta:
        model=Classes
        fields=['id','name','course','course_name','startDate','endDate','roomOfClass','start_time','end_time','roomOfClass_details','capacity','is_active','is_archived']


class ClassesListSerializer(CalendarModelSerializer):
    calendar_module = "batches"
    roomOfClass_details = RoomMiniSerializer(source="roomOfClass", read_only=True)
    teachers = serializers.PrimaryKeyRelatedField(many=True, read_only=True)
    teachers_details = serializers.SerializerMethodField()
    student_count = serializers.SerializerMethodField()
    teachers_count = serializers.SerializerMethodField()

    class Meta:
        model = Classes
        fields = [
            "id",
            "name",
            "course",
            "course_name",
            "subjects",
            "teachers",
            "teachers_details",
            "startDate",
            "endDate",
            "student_count",
            "teachers_count",
            "roomOfClass",
            "roomOfClass_details",
            "start_time",
            "end_time",
            "capacity",
            "is_active",
            "is_archived",
        ]

    def get_teachers_details(self, obj):
        return [{"id": teacher.id, "full_name": teacher.full_name} for teacher in obj.teachers.all()]

    def get_teachers_count(self, obj):
        return getattr(obj, "teachers_total", None) if getattr(obj, "teachers_total", None) is not None else obj.teachers.count()

    def get_student_count(self, obj):
        return getattr(obj, "active_student_count", None) if getattr(obj, "active_student_count", None) is not None else obj.enrollments.filter(active_enrollment_q()).count()


class EnrollmentSerializer(CalendarModelSerializer):
    calendar_module = "admissions"
    student_name = serializers.CharField(source="student.name", read_only=True)
    course_name = serializers.CharField(source="course.name", read_only=True)
    batch_name = serializers.CharField(source="batch.name", read_only=True)
    batch_details = ClassesMiniSerialiser(source="batch", read_only=True)

    class Meta:
        model = Enrollment
        fields = "__all__"
        read_only_fields = ["tenant", "created_by", "created_at", "updated_at", "is_archived"]
        extra_kwargs = {"course": {"required": False}}
        validators = []

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        request = self.context.get("request")
        if request:
            for name, model in (("student", Students), ("batch", Classes), ("course", Course)):
                self.fields[name].queryset = model.objects.filter(tenant=request.user.tenant)

    def validate(self, attrs):
        student = attrs.get("student", getattr(self.instance, "student", None))
        batch = attrs.get("batch", getattr(self.instance, "batch", None))
        if self.instance:
            for field in ("student", "batch", "course", "enrollment_date"):
                if field in attrs and attrs[field] != getattr(self.instance, field):
                    raise serializers.ValidationError({field: "Enrollment identity and start date cannot be changed. Use promotion or transfer for a batch change."})
        if student and batch:
            try:
                attrs["course"] = validate_enrollment(
                    tenant=student.tenant, student=student, batch=batch,
                    course=attrs.get("course", getattr(self.instance, "course", None)),
                    status=attrs.get("status", getattr(self.instance, "status", Enrollment.Status.ACTIVE)), instance=self.instance,
                )
            except ModelValidationError as exc:
                raise serializers.ValidationError(exc.message_dict if hasattr(exc, "message_dict") else exc.messages)
        return attrs


class PromotionHistorySerializer(CalendarModelSerializer):
    calendar_module = "students"
    student_name = serializers.CharField(source="student.name", read_only=True)
    student_number = serializers.CharField(source="student.formatted_student_number", read_only=True)
    old_class_name = serializers.CharField(source="old_class.name", read_only=True)
    new_class_name = serializers.CharField(source="new_class.name", read_only=True)
    old_course_name = serializers.CharField(source="old_class.course.name", read_only=True)
    new_course_name = serializers.CharField(source="new_class.course.name", read_only=True)
    promoted_by_username = serializers.CharField(source="promoted_by.username", read_only=True)

    class Meta:
        model = PromotionHistory
        fields = [
            "id",
            "tenant",
            "student",
            "student_name",
            "student_number",
            "old_enrollment",
            "new_enrollment",
            "old_class",
            "old_class_name",
            "old_course_name",
            "new_class",
            "new_class_name",
            "new_course_name",
            "promotion_date",
            "promoted_by",
            "promoted_by_username",
            "remarks",
            "created_at",
        ]
        read_only_fields = fields


class PromotionCreateSerializer(serializers.Serializer):
    student = serializers.IntegerField(min_value=1)
    source_enrollment = serializers.IntegerField(min_value=1, required=False)
    new_batch = serializers.IntegerField()
    promotion_date = ShamsiDateField(required=False)
    remarks = serializers.CharField(required=False, allow_blank=True)


class StudentsSerializer(CalendarModelSerializer):
    calendar_module = "students"
    username = serializers.CharField(source="user.username", required=False)
    password = serializers.CharField(write_only=True, required=False, allow_blank=True)
    first_name = serializers.CharField(source="user.first_name", required=False)
    last_name = serializers.CharField(source="user.last_name", required=False)
    email = serializers.EmailField(source="user.email", required=False, allow_blank=True)
    phone = serializers.CharField(source="user.phone", required=False, allow_blank=True)
    user_is_active = serializers.BooleanField(source="user.is_active", read_only=True)
    attendances=serializers.SerializerMethodField()
    marks=MarksSerializer(many=True,read_only=True)
    current_enrollments=serializers.SerializerMethodField()
    previous_enrollments=serializers.SerializerMethodField()
    student_number_display = serializers.CharField(source="formatted_student_number", read_only=True)
    billing_total = serializers.SerializerMethodField()
    billing_paid = serializers.SerializerMethodField()
    billing_outstanding = serializers.SerializerMethodField()
    billing_invoice_count = serializers.SerializerMethodField()
    class Meta:
        model=Students
        fields=[
            'id','username','password','first_name','last_name','email','phone','user_is_active',
            'name','f_name','role_number','parent_mobile_number','student_number','student_number_display','address',
            'enrollment_date','is_active','is_archived',
            'current_enrollments','previous_enrollments','attendances','marks',
            'billing_total','billing_paid','billing_outstanding','billing_invoice_count'
        ]
        read_only_fields = ["name", "role_number", "student_number", "student_number_display", "enrollment_date", "is_archived"]

    def get_attendances(self, obj):
        rows = [row for row in obj.attendances.all() if row.is_marked]
        return AttendanceSerializer(rows, many=True, context=self.context).data

    def get_current_enrollments(self, obj):
        enrollments = getattr(obj, "current_enrollment_rows", None)
        if enrollments is None:
            enrollments = obj.enrollments.filter(active_enrollment_q()).select_related("student", "course", "batch__course", "batch__roomOfClass")
        return EnrollmentSerializer(enrollments, many=True, context=self.context).data

    def get_previous_enrollments(self, obj):
        enrollments = getattr(obj, "previous_enrollment_rows", None)
        if enrollments is None:
            enrollments = obj.enrollments.exclude(active_enrollment_q()).select_related("student", "course", "batch__course", "batch__roomOfClass")
        return EnrollmentSerializer(enrollments, many=True, context=self.context).data

    def get_billing_total(self, obj):
        return getattr(obj, "billing_total", 0) or 0

    def get_billing_paid(self, obj):
        return getattr(obj, "billing_paid", 0) or 0

    def get_billing_outstanding(self, obj):
        return getattr(obj, "billing_outstanding", 0) or 0

    def get_billing_invoice_count(self, obj):
        return getattr(obj, "billing_invoice_count", 0) or 0
    
    def validate(self, attrs):
        user_data = attrs.get("user", {})
        if self.instance is None and not attrs.get("password"):
            raise serializers.ValidationError({"password": "Password is required when creating a student."})
        if self.instance is None:
            for field in ["username", "first_name", "last_name"]:
                if not user_data.get(field):
                    raise serializers.ValidationError({field: f"{field.replace('_', ' ').title()} is required."})
        return attrs

    def create(self, validated_data):
        user_data = validated_data.pop("user", {})
        password = validated_data.pop("password")
        return create_student(
            tenant=validated_data.pop("tenant"),
            username=user_data.get("username"),
            password=password,
            first_name=user_data.get("first_name"),
            last_name=user_data.get("last_name"),
            email=user_data.get("email", ""),
            phone=user_data.get("phone", ""),
            **validated_data,
        )

    def update(self, instance, validated_data):
        user_data = validated_data.pop("user", {})
        password = validated_data.pop("password", None)
        student = update_student(
            instance,
            username=user_data.get("username"),
            password=password,
            first_name=user_data.get("first_name"),
            last_name=user_data.get("last_name"),
            email=user_data.get("email"),
            phone=user_data.get("phone"),
            **validated_data,
        )
        # Prefetch to_attr lists survive DRF's relation-cache invalidation.
        # A status change can move every enrollment between these two groups.
        for name in ("current_enrollment_rows", "previous_enrollment_rows"):
            student.__dict__.pop(name, None)
        return student



class StudentsListSerializer(CalendarModelSerializer):
    calendar_module = "students"
    student_number_display = serializers.CharField(source="formatted_student_number", read_only=True)
    phone = serializers.CharField(source="user.phone", read_only=True)
    email = serializers.EmailField(source="user.email", read_only=True)
    current_enrollments = serializers.SerializerMethodField()
    attendance_percentage = serializers.SerializerMethodField()
    performance_average = serializers.SerializerMethodField()
    billing_total = serializers.SerializerMethodField()
    billing_paid = serializers.SerializerMethodField()
    billing_outstanding = serializers.SerializerMethodField()
    billing_invoice_count = serializers.SerializerMethodField()

    class Meta:
        model = Students
        fields = [
            "id",
            "name",
            "f_name",
            "role_number",
            "parent_mobile_number",
            "student_number",
            "student_number_display",
            "enrollment_date",
            "is_active",
            "is_archived",
            "phone",
            "email",
            "current_enrollments",
            "attendance_percentage",
            "performance_average",
            "billing_total",
            "billing_paid",
            "billing_outstanding",
            "billing_invoice_count",
        ]

    def get_current_enrollments(self, obj):
        enrollments = getattr(obj, "active_enrollments", None)
        if enrollments is None:
            enrollments = obj.enrollments.filter(active_enrollment_q()).select_related("course", "batch")
        return [
            {
                "id": enrollment.id,
                "course": enrollment.course_id,
                "course_name": enrollment.course.name if enrollment.course_id else "",
                "batch": enrollment.batch_id,
                "batch_name": enrollment.batch.name if enrollment.batch_id else "",
                "status": enrollment.status,
                "enrollment_date": enrollment.enrollment_date,
            }
            for enrollment in enrollments
        ]

    def get_attendance_percentage(self, obj):
        total = getattr(obj, "attendance_count", 0) or 0
        present = getattr(obj, "attended_count", 0) or 0
        return round((present / total) * 100) if total else 0

    def get_performance_average(self, obj):
        average = getattr(obj, "performance_average", None)
        return round(float(average), 1) if average is not None else None

    def get_billing_total(self, obj):
        return getattr(obj, "billing_total", 0) or 0

    def get_billing_paid(self, obj):
        return getattr(obj, "billing_paid", 0) or 0

    def get_billing_outstanding(self, obj):
        return getattr(obj, "billing_outstanding", 0) or 0

    def get_billing_invoice_count(self, obj):
        return getattr(obj, "billing_invoice_count", 0) or 0

class TeachersSerializer(CalendarModelSerializer):
    calendar_module = "teachers"
    username = serializers.CharField(source="user.username", required=False)
    password = serializers.CharField(write_only=True, required=False, allow_blank=True)
    user_is_active = serializers.BooleanField(source="user.is_active", read_only=True)
    user_is_deactivated = serializers.BooleanField(source="user.is_deactivated", read_only=True)
    classes=ClassesMiniSerialiser(many=True,read_only=True)
    class Meta:
        model=Teachers
        fields=['id','username','password','user_is_active','user_is_deactivated','full_name','email_address','subject','phone_number','department','classes','is_active','is_archived']
        read_only_fields = ["is_archived"]

    def validate(self, attrs):
        user_data = attrs.get("user", {})
        if self.instance is None and not attrs.get("password"):
            raise serializers.ValidationError({"password": "Password is required when creating a teacher."})
        if self.instance is None and not user_data.get("username"):
            raise serializers.ValidationError({"username": "Username is required."})
        if self.instance is None and not attrs.get("email_address"):
            raise serializers.ValidationError({"email_address": "Email is required."})
        return attrs

    def create(self, validated_data):
        user_data = validated_data.pop("user", {})
        password = validated_data.pop("password")
        email = validated_data.pop("email_address", "")
        return create_teacher(
            tenant=validated_data.pop("tenant"),
            username=user_data.get("username"),
            password=password,
            email=email,
            **validated_data,
        )

    def update(self, instance, validated_data):
        user_data = validated_data.pop("user", {})
        password = validated_data.pop("password", None)
        return update_teacher(
            instance,
            username=user_data.get("username"),
            password=password,
            email=validated_data.get("email_address"),
            full_name=validated_data.get("full_name"),
            phone_number=validated_data.get("phone_number"),
            subject=validated_data.get("subject"),
            department=validated_data.get("department"),
            is_active=validated_data.get("is_active"),
        )

class EventSerializer(CalendarModelSerializer):
    calendar_module = "schedules"
    class Meta:
        model=Events
        fields=['id','title','discription','image','date']

class UserSerializer(CalendarModelSerializer):
    teacher_profile = TeachersSerializer(read_only=True)
    student_profile = StudentsSerializer(read_only=True)

    class Meta:
        model = User
        fields = ['id', 'username', 'role', 'role_slug', 'teacher_profile', 'student_profile']

class ClassesSerializer(CalendarModelSerializer):
    calendar_module = "batches"
    course = serializers.PrimaryKeyRelatedField(
        queryset=Course.objects.all(), required=True, allow_null=False,
        error_messages={
            "required": "Select a course for this batch.",
            "null": "Select a course for this batch.",
        },
    )
    enrollments=serializers.SerializerMethodField()
    roomOfClass = serializers.PrimaryKeyRelatedField(
        queryset=RoomOfClass.objects.all(), required=False, allow_null=True
    )
    total_earnings = serializers.SerializerMethodField()
    teachers=serializers.PrimaryKeyRelatedField(
        many=True,queryset=Teachers.objects.all(), required=False
    )
    teachers_details=TeachersSerializer(many=True, source='teachers', read_only=True)
    roomOfClass_details = RoomMiniSerializer(
        source='roomOfClass', read_only=True
    )
    student_count=serializers.SerializerMethodField()
    teachers_count=serializers.SerializerMethodField()
    assignments=AssignmentSerializer(many=True,read_only=True)
    
    class Meta:
        model=Classes
        fields=['id','name','course','course_name','subjects','teachers','teachers_details','startDate','endDate','enrollments','student_count','teachers_count',
                'total_earnings','roomOfClass','start_time','end_time','capacity','assignments','roomOfClass_details','is_active','is_archived']

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        request = self.context.get("request")
        if request:
            self.fields["course"].queryset = Course.objects.filter(tenant=request.user.tenant)

    def get_total_earnings(self, obj):
        if hasattr(obj, "revenue_total"):
            return obj.revenue_total
        return obj.total_earnings()
    
        
    def get_teachers_count(self, obj):
        return obj.teachers.count()
    def get_enrollments(self, obj):
        enrollments = getattr(obj, "active_enrollments", None)
        if enrollments is None:
            enrollments = obj.enrollments.filter(active_enrollment_q()).select_related("student", "course", "batch__course", "batch__roomOfClass")
        return EnrollmentSerializer(enrollments, many=True, context=self.context).data
    def get_student_count(self, obj):
        if hasattr(obj, "active_enrollments"):
            return len(obj.active_enrollments)
        return obj.enrollments.filter(active_enrollment_q()).count()


class CourseSerializer(CalendarModelSerializer):
    calendar_module = "batches"
    batches = ClassesMiniSerialiser(many=True, read_only=True)
    batch_count = serializers.SerializerMethodField()
    active_student_count = serializers.SerializerMethodField()
    total_revenue = serializers.SerializerMethodField()

    class Meta:
        model = Course
        fields = [
            "id",
            "tenant",
            "name",
            "code",
            "description",
            "duration_weeks",
            "fee",
            "is_active",
            "is_archived",
            "archived_at",
            "created_at",
            "updated_at",
            "batches",
            "batch_count",
            "active_student_count",
            "total_revenue",
        ]
        read_only_fields = ["tenant", "archived_at", "created_at", "updated_at", "batch_count", "active_student_count", "total_revenue", "batches"]

    def get_batch_count(self, obj):
        return obj.batches.count()

    def get_active_student_count(self, obj):
        if hasattr(obj, "active_students_total"):
            return obj.active_students_total
        return Enrollment.objects.filter(active_enrollment_q(), course=obj).count()

    def get_total_revenue(self, obj):
        from .models import Invoice
        if hasattr(obj, "revenue_total"):
            return obj.revenue_total
        return Invoice.objects.filter(course=obj).exclude(status=Invoice.Status.CANCELLED).aggregate(total=Sum("paid_amount"))["total"] or 0

    def get_teachers_count(self, obj):
        return 0


class StaffSerializer(CalendarModelSerializer):
    username = serializers.CharField(source="user.username", required=False, max_length=150,
        validators=User._meta.get_field("username").validators)
    password = serializers.CharField(write_only=True, required=False, allow_blank=True, trim_whitespace=False)
    account_role = serializers.PrimaryKeyRelatedField(source="user.role", queryset=Role.objects.all(), required=False)
    account_role_name = serializers.CharField(source="user.role.name", read_only=True)
    account_is_active = serializers.BooleanField(write_only=True, required=False)
    user_is_active = serializers.BooleanField(source="user.is_active", read_only=True)
    user_is_deactivated = serializers.BooleanField(source="user.is_deactivated", read_only=True)

    class Meta:
        model = Staff
        fields = ["id", "tenant", "user", "name", "role", "phone_number", "email", "photo",
                  "username", "password", "account_role", "account_role_name", "account_is_active",
                  "user_is_active", "user_is_deactivated"]
        read_only_fields = ["tenant", "user"]

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        request = self.context.get("request")
        self.fields["account_role"].queryset = Role.objects.filter(
            tenant_id=getattr(getattr(request, "user", None), "tenant_id", None))
        # This is an optional select value, not an unchecked HTML checkbox.
        self.fields["account_is_active"].default_empty_html = serializers.empty

    def create(self, validated_data):
        return self._save(validated_data)

    def update(self, instance, validated_data):
        return self._save(validated_data, instance)

    def _save(self, validated_data, instance=None):
        from .services.staff_service import save_staff
        validated_data.pop("tenant", None)
        return save_staff(actor=self.context["request"].user, staff=instance,
            user_data=validated_data.pop("user", {}), password=validated_data.pop("password", None),
            account_is_active=validated_data.pop("account_is_active", None), **validated_data)

class ExpenseCategorySerializer(CalendarModelSerializer):
    class Meta:
        model=ExpenseCategory
        fields='__all__'
        read_only_fields=["tenant","created_at"]


class ExpensesSerializer(CalendarModelSerializer):
    calendar_module = "expenses"
    category_name = serializers.CharField(source="category.name", read_only=True)
    created_by_username = serializers.CharField(source="created_by.username", read_only=True)
    approved_by_username = serializers.CharField(source="approved_by.username", read_only=True)

    class Meta:
        model=Expenses
        fields='__all__'
        read_only_fields=["tenant","expense_number","created_by","approved_by","approval_date","created_at","updated_at"]

    def validate(self, attrs):
        if self.instance and (hasattr(self.instance, "salary_payment") or hasattr(self.instance, "salary_advance")):
            raise serializers.ValidationError("Payroll cash expenses are permanent. Use payroll adjustments for corrections.")
        title = attrs.get("title") or attrs.get("name")
        if not title:
            raise serializers.ValidationError({"title": "Expense title is required."})
        amount = attrs.get("amount", getattr(self.instance, "amount", None))
        if amount is not None and amount <= 0:
            raise serializers.ValidationError({"amount": "Amount must be greater than zero."})
        return attrs


class BudgetSerializer(CalendarModelSerializer):
    calendar_module = "expenses"
    category_name = serializers.CharField(source="category.name", read_only=True)
    spent_amount = serializers.DecimalField(max_digits=12, decimal_places=2, read_only=True)
    remaining_amount = serializers.DecimalField(max_digits=12, decimal_places=2, read_only=True)
    used_percentage = serializers.FloatField(read_only=True)

    class Meta:
        model=Budget
        fields='__all__'
        read_only_fields=["tenant","created_at","updated_at","spent_amount","remaining_amount","used_percentage"]


class RecurringExpenseSerializer(CalendarModelSerializer):
    calendar_module = "expenses"
    category_name = serializers.CharField(source="category.name", read_only=True)

    class Meta:
        model=RecurringExpense
        fields='__all__'
        read_only_fields=["tenant","created_at"]
    
class ExpenseHistorySerializer(CalendarModelSerializer):
    calendar_module = "expenses"
    class Meta:
        model=ExpenseHistory
        fields='__all__'
class RoomSerializer(CalendarModelSerializer):
    classes=ClassesSerializer(many=True,required=False)
    class Meta:
        model=RoomOfClass
        fields=['id','name','classes']


# class AdmissionSerializer(serializers.Serializer):
#     student = serializers.DictField()
#     account = serializers.DictField(required=False)
#     academic = serializers.DictField()

#     def validate(self, attrs):
#         student = attrs.get("student") or {}
#         account = attrs.get("account") or {}
#         academic = attrs.get("academic") or {}
#         if not student.get("first_name") or not student.get("last_name"):
#             raise serializers.ValidationError({"student": "First name and last name are required."})
#         if account.get("create_user", True) and (not account.get("username") or not account.get("password")):
#             raise serializers.ValidationError({"account": "Username and password are required when account creation is enabled."})
#         if not academic.get("batch"):
#             raise serializers.ValidationError({"academic": "Batch is required."})
#         return attrs



class AdmissionStudentSerializer(serializers.Serializer):
    first_name = serializers.CharField()
    last_name = serializers.CharField()
    email = serializers.EmailField(required=False, allow_blank=True)
    phone = serializers.CharField(required=False, allow_blank=True)
    guardian_name = serializers.CharField(required=False, allow_blank=True)
    parent_mobile_number = serializers.CharField(required=False, allow_blank=True)
    address = serializers.CharField(required=False, allow_blank=True)


class AdmissionAccountSerializer(serializers.Serializer):
    create_user = serializers.BooleanField(default=True)
    username = serializers.CharField(required=False)
    password = serializers.CharField(required=False)
    email = serializers.EmailField(required=False, allow_blank=True)
    phone = serializers.CharField(required=False, allow_blank=True)


class AdmissionAcademicSerializer(serializers.Serializer):
    batch = serializers.IntegerField(min_value=1, required=False)
    batches = serializers.ListField(child=serializers.IntegerField(min_value=1), required=False, allow_empty=False)
    enrollment_date = ShamsiDateField(required=False)
    status = serializers.ChoiceField(choices=Enrollment.Status.choices, default="active")

    def validate(self, attrs):
        if bool(attrs.get("batch")) == bool(attrs.get("batches")):
            raise serializers.ValidationError("Provide a batch or a list of batches.")
        ids = attrs.get("batches") or [attrs["batch"]]
        if len(ids) != len(set(ids)):
            raise serializers.ValidationError({"batches": "Select each batch only once."})
        request = self.context.get("request")
        if request and Classes.objects.filter(tenant=request.user.tenant, pk__in=ids).count() != len(ids):
            raise serializers.ValidationError({"batches": "Select batches belonging to this institution."})
        return attrs

class AdmissionSerializer(serializers.Serializer):
    student = AdmissionStudentSerializer()
    account = AdmissionAccountSerializer(required=False)
    academic = AdmissionAcademicSerializer()

    def validate(self, attrs):
        account = attrs.get("account") or {}

        if account.get("create_user", True):
            if not account.get("username") or not account.get("password"):
                raise serializers.ValidationError({
                    "account": "Username and password are required when account creation is enabled."
                })

        return attrs
