from beanie import Document
from pydantic import Field
from typing import Optional

class User(Document):
    registration_number: str
    name: str
    branch: str
    cgpa: float = 0.0
    attendance: float = 0.0
    current_semester: str = ""
    hashed_password: str

    class Settings:
        name = "users"
        indexes = [
            "registration_number"
        ]

class Goal(Document):
    title: str
    category: str
    progress: float = 0.0
    streak: int = 0
    owner_id: str
    # Richer fields for LLM context and Study Buddy
    priority: str = "medium"  # low, medium, high
    deadline: str = ""        # ISO date string
    notes: str = ""           # user notes the LLM can reference
    subtasks: list = []       # list of {title, time_slot, done} dicts created by LLM

    class Settings:
        name = "goals"

class Schedule(Document):
    time: str
    title: str
    loc: str
    type: str # Theory, Lab, Chill
    status: str # Done, Live, Upcoming
    semester: str
    owner_id: str
    class_id: str = ""
    attended_classes: int = 0
    total_classes: int = 0
    attendance_percentage: int = 0

    class Settings:
        name = "schedules"

class Grade(Document):
    owner_id: str
    course_code: str
    course_title: str
    course_type: str
    credits: float
    grade: str
    exam_month: str
    result_declared: str

    class Settings:
        name = "grades"

class Task(Document):
    owner_id: str
    goal_id: str = ""    # optional link to a Goal
    title: str
    date: str = ""        # ISO date string e.g. '2026-03-29'
    time_slot: str = ""   # e.g. '14:00-15:30'
    done: bool = False
    created_by: str = "ai"  # 'ai' or 'user'

    class Settings:
        name = "tasks"

class ChatMessage(Document):
    owner_id: str
    role: str             # 'user' | 'assistant'
    content: str
    timestamp: str = ""

    class Settings:
        name = "chat_messages"
