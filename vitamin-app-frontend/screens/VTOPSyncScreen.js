import React, { useState, useRef, useContext } from 'react';
import { View, Text, ActivityIndicator, TouchableOpacity, Alert } from 'react-native';
import { WebView } from 'react-native-webview';
import { AppContext } from '../context/AppContext';
import { X, CheckCircle, RefreshCw } from 'lucide-react-native';
import { useNavigation } from '@react-navigation/native';

export default function VTOPSyncScreen() {
  const { currentUser, authToken, API_URL } = useContext(AppContext);
  const navigation = useNavigation();
  const webviewRef = useRef(null);
  
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncSuccess, setSyncSuccess] = useState(false);
  const [statusText, setStatusText] = useState('');

  const handleNavigationStateChange = (navState) => {
    console.log("VTOP WebView Navigated to:", navState.url);
    if (navState.url.includes('/vtop/content')) {
       // NOTE: We intentionally re-inject on every /vtop/content navigation until
       // isSyncing becomes true. This is required because VTOP fires this event multiple
       // times during page initialization, and the page is only "ready" on a later fire.
       // The WebView-side global var (window.__vtopScraping) prevents actual double-execution.
       if (isSyncing || syncSuccess) return;

       const regNo = currentUser?.registration_number?.toUpperCase() || '';
       const grabHtmlJS = `
          (async function scrapeVTOP() {
              // Single-execution guard within the WebView JS context
              if (window.__vtopScraping) return;

              // If the login form is visible, we are not yet logged in — bail
              if (document.getElementById('vtopLoginForm')) return;
              if (window.location.href.indexOf('/vtop/content') === -1) return;
              
              window.__vtopScraping = true;
              window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'SCRAPE_START' }));
              
              try {
                  const regNo = "${regNo}";
                  
                  let csrf = '';
                  const csrfInput = document.querySelector('input[name="_csrf"]');
                  if (csrfInput) { csrf = csrfInput.value; }
                  if (!csrf) {
                      const csrfMeta = document.querySelector('meta[name="_csrf"]');
                      if (csrfMeta) { csrf = csrfMeta.getAttribute('content'); }
                  }
                  if (!csrf) {
                      const forms = document.querySelectorAll('form');
                      for (let i = 0; i < forms.length; i++) {
                          const inp = forms[i].querySelector('input[name="_csrf"]');
                          if (inp) { csrf = inp.value; break; }
                      }
                  }
                  console.log('[VTOP Scraper] regNo=' + regNo + ' csrf=' + csrf.substring(0, 8) + '...');
                  
                  const payload = { timetables: {}, attendance: {}, grades: '' };
                  
                  // Step 1: Get semester list from Timetable dashboard
                  window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'STATUS', text: 'Fetching semesters...' }));
                  const ttInitRes = await fetch('https://vtop.vitbhopal.ac.in/vtop/academics/common/StudentTimeTable', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' },
                      body: 'verifyMenu=true&authorizedID=' + encodeURIComponent(regNo) + '&_csrf=' + encodeURIComponent(csrf) + '&nocache=' + new Date().getTime()
                  });
                  const ttHtml = await ttInitRes.text();
                  console.log('[VTOP Scraper] TT init response length: ' + ttHtml.length);
                  
                  const semesters = [];
                  const parser = new DOMParser();
                  const doc = parser.parseFromString(ttHtml, 'text/html');
                  const semSelect = doc.getElementById('semesterSubId');
                  if (semSelect) {
                      const opts = semSelect.querySelectorAll('option');
                      opts.forEach(function(opt) { if (opt.value) semesters.push(opt.value); });
                  }
                  console.log('[VTOP Scraper] Found semesters: ' + JSON.stringify(semesters));
                  window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'STATUS', text: 'Found ' + semesters.length + ' semesters' }));

                  // Step 2: Timetable per semester
                  for (let i = 0; i < semesters.length; i++) {
                      const sem = semesters[i];
                      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'STATUS', text: 'Timetable ' + (i+1) + '/' + semesters.length }));
                      const bodyTT = '_csrf=' + encodeURIComponent(csrf) + '&semesterSubId=' + encodeURIComponent(sem) + '&authorizedID=' + encodeURIComponent(regNo) + '&x=' + encodeURIComponent(new Date().toUTCString());
                      const resTT = await fetch('https://vtop.vitbhopal.ac.in/vtop/processViewTimeTable', {
                          method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: bodyTT
                      });
                      const ttText = await resTT.text();
                      payload.timetables[sem] = ttText;
                      console.log('[VTOP Scraper] TT for ' + sem + ': ' + ttText.length + ' bytes');
                  }

                  // Step 3: Init attendance session
                  window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'STATUS', text: 'Starting attendance fetch...' }));
                  const attInitRes = await fetch('https://vtop.vitbhopal.ac.in/vtop/academics/common/StudentAttendance', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' },
                      body: 'verifyMenu=true&authorizedID=' + encodeURIComponent(regNo) + '&_csrf=' + encodeURIComponent(csrf) + '&nocache=' + new Date().getTime()
                  });
                  console.log('[VTOP Scraper] Att init status: ' + attInitRes.status);
                  
                  // Step 4: Attendance per semester
                  for (let i = 0; i < semesters.length; i++) {
                      const sem = semesters[i];
                      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'STATUS', text: 'Attendance ' + (i+1) + '/' + semesters.length }));
                      const bodyAtt = '_csrf=' + encodeURIComponent(csrf) + '&semesterSubId=' + encodeURIComponent(sem) + '&authorizedID=' + encodeURIComponent(regNo) + '&x=' + encodeURIComponent(new Date().toUTCString());
                      const resAtt = await fetch('https://vtop.vitbhopal.ac.in/vtop/processViewStudentAttendance', {
                          method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: bodyAtt
                      });
                      const attText = await resAtt.text();
                      payload.attendance[sem] = attText;
                      console.log('[VTOP Scraper] Att for ' + sem + ': ' + attText.length + ' bytes');
                  }

                  // Step 5: Grade History
                  window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'STATUS', text: 'Fetching grade history...' }));
                  const gradeRes = await fetch('https://vtop.vitbhopal.ac.in/vtop/examinations/examGradeView/StudentGradeHistory', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' },
                      body: 'verifyMenu=true&authorizedID=' + encodeURIComponent(regNo) + '&_csrf=' + encodeURIComponent(csrf) + '&nocache=' + new Date().getTime()
                  });
                  payload.grades = await gradeRes.text();
                  console.log('[VTOP Scraper] Grades HTML length: ' + payload.grades.length);

                  window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'LOGIN_SUCCESS', payload: payload }));
              } catch (err) {
                  console.log('[VTOP Scraper] ERROR: ' + err.message);
                  window.__vtopScraping = false;
                  window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'SCRAPE_ERROR', error: err.message }));
              }
          })();
          true;
       `;
       webviewRef.current?.injectJavaScript(grabHtmlJS);
    }
  };

  const handleMessage = async (event) => {
    try {
      const data = JSON.parse(event.nativeEvent.data);
      
      if (data.type === 'SCRAPE_START') {
          console.log('[APP] SCRAPE_START received — showing overlay');
          setIsSyncing(true);
          setStatusText('Starting VTOP data extraction...');
          return;
      }

      if (data.type === 'STATUS') {
          console.log('[APP] Status:', data.text);
          setStatusText(data.text);
          return;
      }

      if (data.type === 'SCRAPE_ERROR') {
          console.log('[APP] Scrape error:', data.error);
          Alert.alert("Scrape Error", data.error);
          setIsSyncing(false);
          return;
      }
      
      if (data.type === 'LOGIN_SUCCESS') {         
         const payload = data.payload;
         const numTT = Object.keys(payload?.timetables || {}).length;
         console.log(`[APP] LOGIN_SUCCESS: ${numTT} semesters, grades length=${payload?.grades?.length || 0}`);
         setStatusText(`Uploading ${numTT} semesters to server...`);
         setIsSyncing(true);
         
         const res = await fetch(`${API_URL}/schedules/sync-vtop`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${authToken}` },
            body: JSON.stringify({ payload: payload })
         });
         
         console.log('[APP] Backend response status:', res.status);
         const resBody = await res.text();
         console.log('[APP] Backend response body:', resBody.substring(0, 300));
         
         if (res.ok) {
            setSyncSuccess(true);
            setTimeout(() => { if (navigation.canGoBack()) navigation.goBack() }, 2000);
         } else {
            Alert.alert("Sync Failed", `Backend error ${res.status}: ${resBody.substring(0, 200)}`);
            setIsSyncing(false);
         }
      }
    } catch (e) {
      console.log('[APP] handleMessage error:', e.message);
      setIsSyncing(false);
      Alert.alert("Error", e.message);
    }
  };

  if (syncSuccess) {
     return (
        <View className="flex-1 bg-surface items-center justify-center p-6">
           <CheckCircle size={80} color="#10B981" className="mb-6" />
           <Text className="text-2xl font-bold text-black text-center mb-2">VTOP Sync Complete!</Text>
           <Text className="text-textLight text-center">Timetable, attendance, and grade history imported.</Text>
        </View>
     );
  }

  return (
    <View className="flex-1 bg-bg relative">
      <View className="h-20 bg-surface flex-row items-end justify-between px-6 pb-4 border-b border-border shadow-sm pt-8">
         <View>
            <Text className="text-xl font-bold text-black">VTOP Login</Text>
            <Text className="text-xs text-textLight">Login to sync your classes and grades.</Text>
         </View>
         <View className="flex-row">
            {!isSyncing && (
               <TouchableOpacity onPress={() => webviewRef.current?.reload()} className="p-2 bg-bg rounded-full border border-border mr-2">
                  <RefreshCw size={20} color="black" />
               </TouchableOpacity>
            )}
            <TouchableOpacity onPress={() => navigation.goBack()} className="p-2 bg-bg rounded-full border border-border">
               <X size={20} color="black" />
            </TouchableOpacity>
         </View>
      </View>

      <View className="flex-1 bg-bg relative">
         <WebView
            ref={webviewRef}
            source={{ uri: 'https://vtop.vitbhopal.ac.in/vtop/open/login' }}
            sharedCookiesEnabled={true}
            onShouldStartLoadWithRequest={(req) => {
               if (req.url === 'about:srcdoc') return false;
               return true;
            }}
            onNavigationStateChange={handleNavigationStateChange}
            onMessage={handleMessage}
            startInLoadingState={true}
            renderLoading={() => (
               <View className="absolute inset-0 items-center justify-center bg-bg opacity-80 z-40">
                  <ActivityIndicator size="large" color="#000" />
               </View>
            )}
         />
         {isSyncing && (
            <View className="absolute inset-0 bg-bg items-center justify-center p-6 z-50">
               <ActivityIndicator size="large" color="#000" className="mb-6" />
               <Text className="text-xl font-bold text-black text-center mb-2">Syncing Data...</Text>
               <Text className="text-sm text-textLight text-center mt-2">{statusText}</Text>
            </View>
         )}
      </View>
    </View>
  );
}
