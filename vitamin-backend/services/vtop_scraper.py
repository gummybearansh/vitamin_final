import httpx
from bs4 import BeautifulSoup
import asyncio
import logging

logger = logging.getLogger(__name__)

import re
from typing import Dict, Any

async def scrape_vtop_data(payload: Dict[str, Any], current_user):
    """
    Parses the massive HTML payload map provided by the frontend WebView natively.
    Data connections:
      - Schedule.class_id (e.g. BL2025260501046) links to Attendance row's class_detail
      - Grade.course_code (e.g. CET3007) links to Schedule which stores course_name 
        containing the same code (e.g. "CET3007 - Educational Measurements...")
        This allows the LLM to query: "What is the attendance and grade for course X?"
    """
    logger.info(f"Starting VTOP scrape for {current_user.registration_number}")
    
    try:
        from models import Schedule, Grade
        from bs4 import BeautifulSoup
        
        # 1. Clear old schedules and grades for this user
        await Schedule.find({"owner_id": current_user.registration_number}).delete()
        await Grade.find({"owner_id": current_user.registration_number}).delete()
        
        # 2. Parse Timetables
        timetables = payload.get('timetables', {})
        total_courses_saved = 0
        schedules_to_insert = []
        for sem, html in timetables.items():
            soup = BeautifulSoup(html, 'html.parser')
            table = soup.find('table', {'class': 'table'})
            if not table: continue
            
            rows = table.find_all('tr')[1:]
            for row in rows:
                cols = row.find_all('td')
                if len(cols) < 12: continue
                
                course_p = cols[2].find_all('p')
                course_name = course_p[0].text.strip() if course_p else cols[2].text.strip()
                
                class_id_p = cols[6].find_all('p')
                class_id = class_id_p[0].text.strip() if class_id_p else cols[6].text.strip()
                
                slot_venue_p = cols[7].find_all('p')
                slot = slot_venue_p[0].text.strip().replace(" -", "") if slot_venue_p else ""
                venue = slot_venue_p[1].text.strip() if len(slot_venue_p) > 1 else ""
                
                new_sch = Schedule(
                    time=slot,
                    title=course_name,
                    loc=venue,
                    type="Theory",
                    status="Live",
                    semester=sem,
                    owner_id=current_user.registration_number,
                    class_id=class_id,
                    attended_classes=0,
                    total_classes=0,
                    attendance_percentage=0
                )
                schedules_to_insert.append(new_sch)
                total_courses_saved += 1
                
        # Map objects in memory by class_id to overlay Attendance data before DB insert
        sch_dict = {sch.class_id: sch for sch in schedules_to_insert if sch.class_id}
                
        # 3. Parse Attendance — overlay onto Schedule objects via class_id
        attendances = payload.get('attendance', {})
        total_percentage = 0.0
        count = 0
        latest_sem = ""
        
        for sem, html in attendances.items():
            latest_sem = sem
            soup = BeautifulSoup(html, 'html.parser')
            table = soup.find('table', {'id': 'AttendanceDetailDataTable'})
            if not table: continue
            
            rows = table.find('tbody').find_all('tr')
            for row in rows:
                cols = row.find_all('td')
                if len(cols) < 9: continue
                
                # col[3] = "BL2025260501046 - F11+F12 - AB-319"
                class_detail = cols[3].text.strip()
                att_class_id = class_detail.split(' - ')[0].strip()
                
                attended_str = cols[5].text.strip()
                total_str = cols[6].text.strip()
                perc_str = cols[7].text.strip().replace('%', '')
                
                try:
                    perc = int(perc_str)
                    attended = int(attended_str)
                    total = int(total_str)
                    
                    total_percentage += perc
                    count += 1
                    
                    # Cross-link to the Schedule using class_id as the FK
                    if att_class_id in sch_dict:
                        sch_dict[att_class_id].attended_classes = attended
                        sch_dict[att_class_id].total_classes = total
                        sch_dict[att_class_id].attendance_percentage = perc
                except: pass
                
        if count > 0:
            avg_attendance = total_percentage / count
            current_user.attendance = avg_attendance
            
        current_user.current_semester = latest_sem
        await current_user.save()
        
        # 4. Insert all Schedule objects — now fully enriched with attendance
        if schedules_to_insert:
            await Schedule.insert_many(schedules_to_insert)

        # 5. Parse Grade History
        # The HTML has TWO tables with class "customTable":
        #   [0] = student info header (name, branch, campus — NOT grades, skip this)
        #   [1] = "Effective Grades" table — the actual grade history rows we want
        # Each row: col[1]=CourseCode, col[2]=Title, col[3]=Type, col[4]=Credits,
        #           col[5]=Grade, col[6]=ExamMonth, col[7]=ResultDeclared
        grades_html = payload.get('grades', '')
        grades_to_insert = []
        if grades_html:
            soup = BeautifulSoup(grades_html, 'html.parser')
            all_tables = soup.find_all('table', class_='customTable')
            # The grades table is the SECOND customTable (index 1)
            grades_table = all_tables[1] if len(all_tables) > 1 else None
            if grades_table:
                rows = grades_table.find_all('tr', class_='tableContent')
                for row in rows:
                    cols = row.find_all('td')
                    if len(cols) < 8:
                        continue
                    
                    course_code = cols[1].text.strip()
                    course_title = cols[2].text.strip()
                    course_type = cols[3].text.strip()
                    
                    try:
                        credits = float(cols[4].text.strip())
                    except:
                        credits = 0.0
                        
                    grade = cols[5].text.strip()
                    exam_month = cols[6].text.strip()
                    result_declared = cols[7].text.strip()
                    
                    # Validate: course code must look like "CSE3005", "MAT1001", etc.
                    import re as _re
                    if not _re.match(r'^[A-Z]{2,4}\d{4}$', course_code):
                        logger.debug(f"Skipping non-course row with course_code='{course_code}'")
                        continue
                    if not grade:
                        continue
                    
                    grades_to_insert.append(Grade(
                        owner_id=current_user.registration_number,
                        course_code=course_code,
                        course_title=course_title,
                        course_type=course_type,
                        credits=credits,
                        grade=grade,
                        exam_month=exam_month,
                        result_declared=result_declared
                    ))
        
        if grades_to_insert:
            await Grade.insert_many(grades_to_insert)
        
        logger.info(f"VTOP scrape complete: {total_courses_saved} classes, {len(grades_to_insert)} grade records.")
        
        return {
            "status": "success",
            "message": f"Synced {total_courses_saved} classes and {len(grades_to_insert)} grade records."
        }
    except Exception as e:
        logger.error(f"Error during VTOP scrape for {current_user.registration_number}: {str(e)}")
        raise e
