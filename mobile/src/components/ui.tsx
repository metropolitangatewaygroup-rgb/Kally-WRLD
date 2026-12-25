import { type ReactNode } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native'

export const colors = { bg: '#0b0b0d', card: '#16161a', line: '#26262c', text: '#f4f4f5', muted: '#9a9aa3', red: '#e5243b', green: '#2fbf71', amber: '#e6a23c' }

export function Screen({ children, pad = true }: { children: ReactNode; pad?: boolean }) { return <View style={[s.screen, pad && { padding: 16 }]}>{children}</View> }
export const H1 = ({ children }: { children: ReactNode }) => <Text style={s.h1}>{children}</Text>
export const Muted = ({ children }: { children: ReactNode }) => <Text style={s.muted}>{children}</Text>
export const Card = ({ children }: { children: ReactNode }) => <View style={s.card}>{children}</View>
export function Button({ title, onPress, busy, disabled, kind = 'primary' }: { title: string; onPress: () => void; busy?: boolean; disabled?: boolean; kind?: 'primary' | 'ghost' }) {
  const off = disabled || busy
  return <Pressable accessibilityRole="button" onPress={off ? undefined : onPress} style={[s.btn, kind === 'ghost' ? s.btnGhost : s.btnPrimary, off && { opacity: 0.5 }]}>{busy ? <ActivityIndicator color="#fff" /> : <Text style={s.btnText}>{title}</Text>}</Pressable>
}
export const Input = (p: TextInputProps) => <TextInput placeholderTextColor={colors.muted} autoCapitalize="none" autoCorrect={false} {...p} style={[s.input, p.style]} />
export const Chip = ({ text, tone = 'muted' }: { text: string; tone?: 'muted' | 'green' | 'amber' | 'red' }) => <Text style={[s.chip, { color: colors[tone], borderColor: colors[tone] }]}>{text}</Text>
export const ErrorText = ({ children }: { children?: string | null }) => children ? <Text style={s.err}>{children}</Text> : null
export function Loading() { return <View style={[s.screen, { justifyContent: 'center' }]}><ActivityIndicator color={colors.red} /></View> }

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  h1: { color: colors.text, fontSize: 24, fontWeight: '700', marginBottom: 4 },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  card: { backgroundColor: colors.card, borderColor: colors.line, borderWidth: 1, borderRadius: 14, padding: 14, marginBottom: 12, gap: 6 },
  btn: { borderRadius: 12, paddingVertical: 13, alignItems: 'center', justifyContent: 'center', minHeight: 46 },
  btnPrimary: { backgroundColor: colors.red }, btnGhost: { borderWidth: 1, borderColor: colors.line },
  btnText: { color: '#fff', fontWeight: '600', fontSize: 15 },
  input: { backgroundColor: colors.card, borderColor: colors.line, borderWidth: 1, borderRadius: 12, color: colors.text, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, marginBottom: 10 },
  chip: { fontSize: 12, borderWidth: 1, borderRadius: 99, paddingHorizontal: 8, paddingVertical: 2, alignSelf: 'flex-start', overflow: 'hidden' },
  err: { color: colors.red, marginBottom: 8 },
})
