import React, { useState, useRef, useEffect, useContext } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ScrollView,
  ActivityIndicator, KeyboardAvoidingView, Platform
} from 'react-native';
import { AppContext } from '../context/AppContext';
import Animated, { FadeInUp, FadeInDown } from 'react-native-reanimated';
import { Send, Sparkles, Trash2 } from 'lucide-react-native';
import * as Haptics from 'expo-haptics';

const QUICK_PROMPTS = [
  "Help me catch up on low attendance",
  "Plan my study session for today",
  "Which subjects need the most focus?",
  "Optimize my day based on my schedule",
];

export default function BuddyScreen() {
  const { theme, API_URL, authToken } = useContext(AppContext);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const scrollRef = useRef(null);

  // Load chat history on mount
  useEffect(() => {
    loadHistory();
  }, []);

  const loadHistory = async () => {
    try {
      const res = await fetch(`${API_URL}/ai/history`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        const data = await res.json();
        const msgs = data.map((m, i) => ({
          id: i.toString(),
          role: m.role,
          text: m.content,
          timestamp: m.timestamp ? new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '',
          actions: [],
        }));
        setMessages(msgs);
      }
    } catch (e) {
      console.log('History load error:', e.message);
    } finally {
      setHistoryLoaded(true);
    }
  };

  const clearHistory = async () => {
    try {
      await fetch(`${API_URL}/ai/history`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      setMessages([]);
    } catch (e) { console.log('Clear error:', e); }
  };

  const scrollToEnd = () => {
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100);
  };

  useEffect(() => { scrollToEnd(); }, [messages.length]);

  const sendMessage = async (text) => {
    const msgText = (text || input).trim();
    if (!msgText || loading) return;

    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setInput('');
    setLoading(true);

    const userMsg = {
      id: Date.now().toString(),
      role: 'user',
      text: msgText,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      actions: [],
    };
    setMessages(prev => [...prev, userMsg]);

    try {
      const res = await fetch(`${API_URL}/ai/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ message: msgText }),
      });

      const data = await res.json();

      if (res.ok) {
        const cocoMsg = {
          id: (Date.now() + 1).toString(),
          role: 'assistant',
          text: data.reply,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          actions: data.actions || [],
        };
        setMessages(prev => [...prev, cocoMsg]);
      } else {
        setMessages(prev => [...prev, {
          id: (Date.now() + 1).toString(),
          role: 'assistant',
          text: `Sorry, I ran into an issue: ${data.detail || 'Unknown error'}`,
          timestamp: '',
          actions: [],
        }]);
      }
    } catch (e) {
      setMessages(prev => [...prev, {
        id: (Date.now() + 1).toString(),
        role: 'assistant',
        text: "Couldn't reach the server. Make sure the backend is running.",
        timestamp: '',
        actions: [],
      }]);
    } finally {
      setLoading(false);
    }
  };

  const isEmpty = messages.length === 0 && historyLoaded;

  return (
    <KeyboardAvoidingView
      className="flex-1"
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={{ backgroundColor: theme.surface }}
    >
      {/* Header */}
      <View
        className="flex-row items-end justify-between px-6 pt-12 pb-4 border-b"
        style={{ backgroundColor: theme.surface, borderColor: theme.border, shadowColor: theme.shadowColor, shadowOpacity: theme.shadowOp, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: theme.elevation }}
      >
        <View className="flex-row items-center">
          <View className="h-12 w-12 rounded-full items-center justify-center mr-3" style={{ backgroundColor: `${theme.primary}20` }}>
            <Sparkles size={22} color={theme.primary} />
          </View>
          <View>
            <Text className="text-xl font-bold" style={{ color: theme.text }}>Coco</Text>
            <Text className="text-xs font-bold" style={{ color: theme.primary }}>Your AI Study Buddy</Text>
          </View>
        </View>
        {messages.length > 0 && (
          <TouchableOpacity onPress={clearHistory} className="p-2 rounded-full border" style={{ backgroundColor: theme.bg, borderColor: theme.border }}>
            <Trash2 size={18} color={theme.textLight} />
          </TouchableOpacity>
        )}
      </View>

      {/* Messages */}
      <ScrollView
        ref={scrollRef}
        className="flex-1 px-4 pt-4"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 12 }}
      >
        {/* Empty state */}
        {isEmpty && (
          <Animated.View entering={FadeInDown.duration(600)} className="items-center mt-12 mb-8 px-4">
            <View className="h-20 w-20 rounded-full items-center justify-center mb-5" style={{ backgroundColor: `${theme.primary}15` }}>
              <Sparkles size={36} color={theme.primary} />
            </View>
            <Text className="text-2xl font-bold text-center mb-2" style={{ color: theme.text }}>Hey, I'm Coco! 👋</Text>
            <Text className="text-center text-sm leading-6 mb-8" style={{ color: theme.textLight }}>
              I know your timetable, attendance, grades and goals. Ask me anything — I can plan your day, create tasks, and help you stay on track.
            </Text>
            <View className="w-full space-y-3">
              {QUICK_PROMPTS.map((prompt, i) => (
                <TouchableOpacity
                  key={i}
                  onPress={() => sendMessage(prompt)}
                  className="p-4 rounded-2xl border"
                  style={{ backgroundColor: theme.bg, borderColor: theme.border }}
                >
                  <Text className="font-medium" style={{ color: theme.text }}>{prompt}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </Animated.View>
        )}

        {/* Chat bubbles */}
        {messages.map((m, i) => {
          const isUser = m.role === 'user';
          return (
            <Animated.View
              key={m.id || i}
              entering={FadeInUp.delay((i % 10) * 30)}
              className={`mb-4 max-w-[82%] ${isUser ? 'self-end' : 'self-start'}`}
            >
              {/* Coco avatar for assistant */}
              {!isUser && (
                <View className="flex-row items-end mb-1">
                  <View className="h-6 w-6 rounded-full items-center justify-center mr-2" style={{ backgroundColor: `${theme.primary}20` }}>
                    <Sparkles size={11} color={theme.primary} />
                  </View>
                  <Text className="text-xs font-bold" style={{ color: theme.primary }}>Coco</Text>
                </View>
              )}

              <View
                className={`p-4 rounded-3xl ${isUser ? 'rounded-tr-sm' : 'rounded-tl-sm border'}`}
                style={{
                  backgroundColor: isUser ? theme.primary : theme.bg,
                  borderColor: isUser ? undefined : theme.border,
                  shadowColor: isUser ? theme.primary : '#000',
                  shadowOpacity: 0.08,
                  shadowRadius: 8,
                  shadowOffset: { width: 0, height: 3 },
                  elevation: 3,
                }}
              >
                <Text
                  className="text-[15px] leading-6 font-medium"
                  style={{ color: isUser ? 'white' : theme.text }}
                >
                  {m.text}
                </Text>
              </View>

              {/* Actions taken by AI (e.g. "Created task X") */}
              {m.actions && m.actions.length > 0 && (
                <View className="mt-2 ml-1">
                  {m.actions.map((action, ai) => (
                    <View key={ai} className="flex-row items-center mt-1">
                      <View className="h-2 w-2 rounded-full mr-2" style={{ backgroundColor: '#10B981' }} />
                      <Text className="text-xs font-medium" style={{ color: '#10B981' }}>{action}</Text>
                    </View>
                  ))}
                </View>
              )}

              <Text
                className={`text-[10px] font-bold mt-1 ${isUser ? 'text-right' : 'text-left'}`}
                style={{ color: theme.textLight }}
              >
                {m.timestamp}
              </Text>
            </Animated.View>
          );
        })}

        {/* Typing indicator */}
        {loading && (
          <Animated.View entering={FadeInUp} className="self-start mb-4">
            <View className="flex-row items-end mb-1">
              <View className="h-6 w-6 rounded-full items-center justify-center mr-2" style={{ backgroundColor: `${theme.primary}20` }}>
                <Sparkles size={11} color={theme.primary} />
              </View>
              <Text className="text-xs font-bold" style={{ color: theme.primary }}>Coco</Text>
            </View>
            <View className="p-4 rounded-3xl rounded-tl-sm border flex-row items-center space-x-2" style={{ backgroundColor: theme.bg, borderColor: theme.border }}>
              <ActivityIndicator size="small" color={theme.primary} />
              <Text className="text-sm ml-2" style={{ color: theme.textLight }}>Thinking...</Text>
            </View>
          </Animated.View>
        )}

        <View className="h-4" />
      </ScrollView>

      {/* Quick prompts (when there are messages) */}
      {!isEmpty && !loading && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          className="px-4 py-2 border-t"
          style={{ borderColor: theme.border, backgroundColor: theme.surface, maxHeight: 60 }}
          contentContainerStyle={{ alignItems: 'center', gap: 8 }}
        >
          {QUICK_PROMPTS.map((p, i) => (
            <TouchableOpacity
              key={i}
              onPress={() => sendMessage(p)}
              className="px-4 py-2 rounded-full border"
              style={{ backgroundColor: theme.bg, borderColor: theme.border }}
            >
              <Text className="text-xs font-semibold" style={{ color: theme.text }}>{p}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      )}

      {/* Input bar */}
      <View
        className="px-4 py-3 border-t flex-row items-center pb-8"
        style={{ backgroundColor: theme.surface, borderColor: theme.border, shadowColor: theme.shadowColor, shadowOpacity: theme.shadowOp, shadowRadius: 10, shadowOffset: { width: 0, height: -4 }, elevation: theme.elevation }}
      >
        <View
          className="flex-1 flex-row items-center rounded-full px-4 h-14 border"
          style={{ backgroundColor: theme.bg, borderColor: theme.border }}
        >
          <TextInput
            value={input}
            onChangeText={setInput}
            placeholder="Ask Coco anything..."
            placeholderTextColor={theme.textLight}
            style={{ flex: 1, color: theme.text, fontSize: 15 }}
            onSubmitEditing={() => sendMessage()}
            returnKeyType="send"
            multiline={false}
          />
        </View>
        <TouchableOpacity
          onPress={() => sendMessage()}
          disabled={!input.trim() || loading}
          className="h-14 w-14 rounded-full items-center justify-center ml-3"
          style={{
            backgroundColor: (!input.trim() || loading) ? `${theme.primary}50` : theme.primary,
            shadowColor: theme.primary,
            shadowOpacity: 0.4,
            shadowRadius: 8,
            shadowOffset: { width: 0, height: 4 },
            elevation: 6,
          }}
        >
          <Send color="white" size={20} style={{ marginLeft: -2 }} />
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}