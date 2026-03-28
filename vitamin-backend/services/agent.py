import os
import logging
from datetime import datetime
from typing import List, Dict, Any

from google import genai
from google.genai import types
from dotenv import load_dotenv

load_dotenv()
logger = logging.getLogger(__name__)

# New SDK client — uses v1 API (not v1beta), supports gemini-2.0-flash-lite free tier
_client = genai.Client(api_key=os.environ.get("GEMINI_API_KEY"))

MODEL = "gemini-2.0-flash-lite"

# ── Function declarations (new SDK format) ────────────────────────────────────
FUNCTION_DECLARATIONS = [
    types.FunctionDeclaration(
        name="create_task",
        description="Create a new study task and optionally link it to a goal. Use this when the user asks you to plan something, schedule a study session, or break a goal into steps.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "title":     types.Schema(type=types.Type.STRING, description="Short description of the task"),
                "date":      types.Schema(type=types.Type.STRING, description="ISO date e.g. 2026-03-29"),
                "time_slot": types.Schema(type=types.Type.STRING, description="Time range e.g. 14:00-15:30"),
                "goal_id":   types.Schema(type=types.Type.STRING, description="MongoDB ID of the goal, or empty string"),
            },
            required=["title"],
        ),
    ),
    types.FunctionDeclaration(
        name="update_task",
        description="Mark a task as done or rename it.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "task_id": types.Schema(type=types.Type.STRING, description="MongoDB _id of the task"),
                "done":    types.Schema(type=types.Type.BOOLEAN, description="True to mark as done"),
                "title":   types.Schema(type=types.Type.STRING, description="New title, if renaming"),
            },
            required=["task_id"],
        ),
    ),
    types.FunctionDeclaration(
        name="delete_task",
        description="Delete a task permanently.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "task_id": types.Schema(type=types.Type.STRING, description="MongoDB _id of the task to delete"),
            },
            required=["task_id"],
        ),
    ),
    types.FunctionDeclaration(
        name="update_goal_progress",
        description="Update the progress percentage of a goal.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "goal_id":      types.Schema(type=types.Type.STRING, description="MongoDB _id of the goal"),
                "progress_pct": types.Schema(type=types.Type.NUMBER, description="New progress 0-100"),
            },
            required=["goal_id", "progress_pct"],
        ),
    ),
]

TOOLS = [types.Tool(function_declarations=FUNCTION_DECLARATIONS)]


# ── Context builder ────────────────────────────────────────────────────────────
async def build_context(user) -> str:
    from models import Schedule, Grade, Goal, Task

    schedules = await Schedule.find({"owner_id": user.registration_number}).to_list()
    grades = await Grade.find({"owner_id": user.registration_number}).to_list()
    goals = await Goal.find({"owner_id": user.registration_number}).to_list()
    tasks = await Task.find({"owner_id": user.registration_number, "done": False}).to_list()

    lines = [
        f"## Student: {user.name} ({user.registration_number})",
        f"## Branch: {user.branch}",
        f"## Current Semester: {user.current_semester or 'Unknown'} | Avg Attendance: {user.attendance:.0f}%",
        f"## CGPA: {user.cgpa}",
        "",
        "### Timetable & Attendance",
    ]

    seen = set()
    for s in schedules:
        if s.semester == user.current_semester and s.title not in seen:
            seen.add(s.title)
            att_str = f"{s.attended_classes}/{s.total_classes} classes | {s.attendance_percentage}%" if s.total_classes else "No data"
            lines.append(f"- {s.title} | Slot: {s.time} | {att_str}")
    lines.append("")

    lines.append("### Grade History")
    for g in grades:
        lines.append(f"- {g.course_code} ({g.course_title}) → {g.grade} | {g.credits} credits | {g.exam_month}")
    lines.append("")

    lines.append("### Goals")
    for g in goals:
        deadline = f" | Deadline: {g.deadline}" if g.deadline else ""
        lines.append(f"- [{g.priority.upper()}] \"{g.title}\" | Progress: {g.progress:.0f}%{deadline}")
        lines.append(f"  goal_id: {str(g.id)}")
    lines.append("")

    lines.append("### Pending Tasks")
    for t in tasks:
        lines.append(f"- [{t.date} {t.time_slot}] {t.title} | task_id: {str(t.id)}")

    return "\n".join(lines)


# ── Function executor ──────────────────────────────────────────────────────────
async def execute_function(name: str, args: dict, user) -> str:
    from models import Task, Goal
    logger.info(f"Executing function: {name}({args})")

    if name == "create_task":
        task = Task(
            owner_id=user.registration_number,
            goal_id=args.get("goal_id", ""),
            title=args["title"],
            date=args.get("date", datetime.now().strftime("%Y-%m-%d")),
            time_slot=args.get("time_slot", ""),
            done=False,
            created_by="ai",
        )
        await task.insert()
        return f"Created task '{task.title}' on {task.date} {task.time_slot}"

    elif name == "update_task":
        from beanie import PydanticObjectId
        try:
            task = await Task.get(PydanticObjectId(args["task_id"]))
            if task and task.owner_id == user.registration_number:
                if "done" in args: task.done = args["done"]
                if "title" in args: task.title = args["title"]
                await task.save()
                return f"Task '{task.title}' {'done ✓' if task.done else 'updated'}"
        except Exception as e:
            return f"Could not update task: {e}"

    elif name == "delete_task":
        from beanie import PydanticObjectId
        try:
            task = await Task.get(PydanticObjectId(args["task_id"]))
            if task and task.owner_id == user.registration_number:
                await task.delete()
                return f"Deleted task '{task.title}'"
        except Exception as e:
            return f"Could not delete task: {e}"

    elif name == "update_goal_progress":
        from beanie import PydanticObjectId
        try:
            goal = await Goal.get(PydanticObjectId(args["goal_id"]))
            if goal and goal.owner_id == user.registration_number:
                goal.progress = float(args["progress_pct"])
                await goal.save()
                return f"Updated goal '{goal.title}' to {goal.progress:.0f}%"
        except Exception as e:
            return f"Could not update goal: {e}"

    return f"Unknown function: {name}"


# ── Main agent entrypoint ──────────────────────────────────────────────────────
async def run_agent(user, user_message: str, history: List[Dict]) -> Dict[str, Any]:
    context = await build_context(user)
    logger.info(f"=== COCO AGENT for {user.registration_number} ===")
    logger.info(f"User message: '{user_message}'")
    logger.info(f"Context size: {len(context)} chars | History: {len(history)} msgs")
    logger.info(f"Context preview:\n{context[:400]}...")

    system_prompt = f"""You are Coco, an AI Study Buddy coach for {user.name}, a VIT Bhopal student.
You are warm, encouraging, and concise. You know everything about their academics from the context below.

You can: create/update/delete tasks, update goal progress, analyse attendance and grades.
Always reference specific data (attendance %, grades, course names) when giving advice.
When you create or modify tasks, briefly confirm what you did.
Today is {datetime.now().strftime("%A, %d %B %Y")}.

## Academic Context
{context}"""

    # Build contents list from history + current message
    contents: List[types.Content] = []
    for msg in history:
        role = "user" if msg["role"] == "user" else "model"
        contents.append(types.Content(role=role, parts=[types.Part(text=msg["content"])]))
    contents.append(types.Content(role="user", parts=[types.Part(text=user_message)]))

    config = types.GenerateContentConfig(
        system_instruction=system_prompt,
        tools=TOOLS,
        tool_config=types.ToolConfig(
            function_calling_config=types.FunctionCallingConfig(
                mode=types.FunctionCallingConfigMode.AUTO
            )
        ),
    )

    logger.info(f"Sending to {MODEL}...")
    actions = []
    MAX_ROUNDS = 5

    for round_num in range(MAX_ROUNDS):
        try:
            response = await _client.aio.models.generate_content(
                model=MODEL,
                contents=contents,
                config=config,
            )
        except Exception as e:
            logger.error(f"Gemini API error (round {round_num}): {e}", exc_info=True)
            raise

        candidate = response.candidates[0]
        logger.info(f"Round {round_num}: {len(candidate.content.parts)} parts")

        # Find function call(s)
        fn_calls = [p for p in candidate.content.parts if p.function_call and p.function_call.name]
        text_parts = [p.text for p in candidate.content.parts if hasattr(p, "text") and p.text]

        if not fn_calls:
            # No function call — we have the final text reply
            for p in candidate.content.parts:
                if hasattr(p, "text") and p.text:
                    logger.info(f"  TEXT: {p.text[:120]}")
            break

        # Append the model's turn (with function calls) to contents
        contents.append(candidate.content)

        # Execute each function call and build function response parts
        fn_response_parts = []
        for fn_call_part in fn_calls:
            fn_name = fn_call_part.function_call.name
            fn_args = dict(fn_call_part.function_call.args)
            logger.info(f"  FUNCTION_CALL: {fn_name}({fn_args})")

            fn_result = await execute_function(fn_name, fn_args, user)
            actions.append(fn_result)

            fn_response_parts.append(
                types.Part(
                    function_response=types.FunctionResponse(
                        name=fn_name,
                        response={"result": fn_result},
                    )
                )
            )

        # Append function results to contents
        contents.append(types.Content(role="user", parts=fn_response_parts))

    # Extract final text
    reply_text = ""
    try:
        for p in response.candidates[0].content.parts:
            if hasattr(p, "text") and p.text:
                reply_text += p.text
    except Exception:
        pass

    if not reply_text:
        reply_text = "Done! " + " | ".join(actions) if actions else "I couldn't process that."

    logger.info(f"=== COCO REPLY ({len(reply_text)} chars): {reply_text[:150]}")
    logger.info(f"=== ACTIONS: {actions}")

    return {"reply": reply_text.strip(), "actions": actions}
