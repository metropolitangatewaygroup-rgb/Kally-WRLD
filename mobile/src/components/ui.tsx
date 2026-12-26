import { useEffect, useRef, type ReactNode } from 'react'
import { Animated, Easing, Image, ImageBackground, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native'
import { LinearGradient } from 'expo-linear-gradient'
import * as Haptics from 'expo-haptics'
import { Ionicons } from '@expo/vector-icons'

// Kally Wrld design tokens. Mirrors the web app (dark, near-black surfaces, one red accent).
export const colors = { bg: '#0a0a0b', card: '#141416', card2: '#1d1d20', line: '#26262a', text: '#f7f7f8', muted: '#a0a2a7', red: '#e5231e', redDeep: '#7a100d', green: '#16a34a', amber: '#f59e0b' }
const MARK = require('../../assets/kw-mark.png')

// The KW mark as the loader: the mark breathes while a red arc orbits it.
export function KWLoader({ size = 72, label }: { size?: number; label?: string }) {
  const spin = useRef(new Animated.Value(0)).current, pulse = useRef(new Animated.Value(0)).current
  useEffect(() => {
    const a = Animated.loop(Animated.timing(spin, { toValue: 1, duration: 1400, easing: Easing.linear, useNativeDriver: true }))
    const b = Animated.loop(Animated.sequence([Animated.timing(pulse, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }), Animated.timing(pulse, { toValue: 0, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true })]))
    a.start(); b.start(); return () => { a.stop(); b.stop() }
  }, [spin, pulse])
  const ring = size + Math.max(14, size * 0.3), rot = spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] })
  const scale = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1.04] }), opacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.65, 1] })
  return <View accessibilityRole="progressbar" accessibilityLabel={label ?? 'Loading'} style={{ alignItems: 'center', justifyContent: 'center' }}>
    <View style={{ width: ring, height: ring, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={{ position: 'absolute', width: ring, height: ring, borderRadius: ring / 2, borderWidth: Math.max(2, size / 28), borderColor: 'transparent', borderTopColor: colors.red, borderRightColor: 'rgba(229,35,30,0.25)', transform: [{ rotate: rot }] }} />
      <Animated.Image source={MARK} resizeMode="contain" style={{ width: size, height: size * 0.96, opacity, transform: [{ scale }] }} />
    </View>
    {label ? <Text style={{ color: colors.muted, marginTop: 14, fontSize: 13, letterSpacing: 1 }}>{label}</Text> : null}
  </View>
}
export function Loading({ label }: { label?: string }) { return <View style={[s.screen, { alignItems: 'center', justifyContent: 'center' }]}><KWLoader size={84} label={label} /></View> }
export const Center = ({ children }: { children?: ReactNode }) => <View style={{ paddingVertical: 48, alignItems: 'center' }}>{children ?? <KWLoader size={48} />}</View>

function FadeIn({ children, style }: { children: ReactNode; style?: object }) {
  const v = useRef(new Animated.Value(0)).current
  useEffect(() => { Animated.timing(v, { toValue: 1, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start() }, [v])
  return <Animated.View style={[{ flex: 1, opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }] }, style]}>{children}</Animated.View>
}
export function Screen({ children, pad = true }: { children: ReactNode; pad?: boolean }) { return <View style={s.screen}><FadeIn style={pad ? { padding: 16 } : undefined}>{children}</FadeIn></View> }

export const H1 = ({ children }: { children: ReactNode }) => <Text style={s.h1}>{children}</Text>
export const Label = ({ children }: { children: ReactNode }) => <Text style={s.label}>{children}</Text>
export const Muted = ({ children }: { children: ReactNode }) => <Text style={s.muted}>{children}</Text>
export const Card = ({ children, tone }: { children: ReactNode; tone?: 'accent' }) => <View style={[s.card, tone === 'accent' && { borderColor: 'rgba(229,35,30,0.45)' }]}>{children}</View>

// Balance-style hero: red-to-black sweep with the mark as a watermark.
export function Hero({ children }: { children: ReactNode }) {
  return <LinearGradient colors={['#b01a16', '#3a0f0e', '#181a1d']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.hero}>
    <Image source={MARK} resizeMode="contain" style={{ position: 'absolute', right: -18, bottom: -22, width: 150, height: 144, opacity: 0.08 }} />
    {children}
  </LinearGradient>
}
export const Stat = ({ label, value }: { label: string; value: string }) => <View style={s.stat}><Text style={s.label}>{label}</Text><Text style={{ color: colors.text, fontSize: 20, fontWeight: '700', marginTop: 4 }}>{value}</Text></View>

export function AuthHero({ tagline = 'YOUR MUSIC. YOUR WORLD.' }: { tagline?: string }) {
  return <View style={{ alignItems: 'center', marginBottom: 26 }}>
    <LinearGradient colors={['rgba(229,35,30,0.55)', 'rgba(229,35,30,0)']} style={{ position: 'absolute', top: -40, width: 280, height: 280, borderRadius: 140 }} />
    <Image source={MARK} resizeMode="contain" style={{ width: 92, height: 88, marginTop: 8 }} />
    <Text style={{ color: colors.text, fontSize: 22, fontWeight: '800', letterSpacing: 6, marginTop: 14 }}>KALLY WRLD</Text>
    <Text style={{ color: colors.muted, fontSize: 11, letterSpacing: 3, marginTop: 6 }}>{tagline}</Text>
  </View>
}

export function Button({ title, onPress, busy, disabled, kind = 'primary' }: { title: string; onPress: () => void; busy?: boolean; disabled?: boolean; kind?: 'primary' | 'ghost' }) {
  const off = disabled || busy
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!off, busy: !!busy }} disabled={off}
    onPress={() => { void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined); onPress() }}
    style={({ pressed }) => [s.btn, kind === 'ghost' ? s.btnGhost : s.btnPrimary, pressed && { transform: [{ scale: 0.98 }], opacity: 0.9 }, disabled && !busy && { opacity: 0.45 }]}>
    {busy ? <KWLoader size={20} /> : <Text style={s.btnText}>{title}</Text>}
  </Pressable>
}
export const Input = (p: TextInputProps) => <TextInput placeholderTextColor={colors.muted} autoCapitalize="none" autoCorrect={false} selectionColor={colors.red} {...p} style={[s.input, p.editable === false && { opacity: 0.55 }, p.style]} />
export const Chip = ({ text, tone = 'muted' }: { text: string; tone?: 'muted' | 'green' | 'amber' | 'red' }) => <Text style={[s.chip, { color: colors[tone], borderColor: colors[tone] }]}>{text.toUpperCase()}</Text>
export const ErrorText = ({ children }: { children?: string | null }) => children ? <View style={s.err}><Text style={{ color: '#ff8a86', fontSize: 14 }}>{children}</Text></View> : null

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  h1: { color: colors.text, fontSize: 32, fontWeight: '800', letterSpacing: -0.8, marginBottom: 6 },
  label: { color: colors.muted, fontSize: 11, fontWeight: '600', letterSpacing: 1.6, textTransform: 'uppercase' },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  card: { backgroundColor: colors.card, borderColor: colors.line, borderWidth: StyleSheet.hairlineWidth, borderRadius: 22, padding: 16, marginBottom: 12, gap: 8 },
  hero: { borderRadius: 22, padding: 20, marginBottom: 14, overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(229,35,30,0.35)', gap: 4 },
  stat: { flex: 1, backgroundColor: colors.card, borderColor: colors.line, borderWidth: 1, borderRadius: 16, padding: 14 },
  btn: { borderRadius: 99, paddingVertical: 14, alignItems: 'center', justifyContent: 'center', minHeight: 50 },
  btnPrimary: { backgroundColor: colors.red }, btnGhost: { borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card },
  btnText: { color: '#fff', fontWeight: '700', fontSize: 15, letterSpacing: 0.3 },
  input: { backgroundColor: colors.card, borderColor: colors.line, borderWidth: 1, borderRadius: 16, color: colors.text, paddingHorizontal: 14, paddingVertical: 13, fontSize: 16, marginBottom: 10 },
  chip: { fontSize: 10, fontWeight: '700', letterSpacing: 1, borderWidth: 1, borderRadius: 99, paddingHorizontal: 9, paddingVertical: 3, alignSelf: 'flex-start', overflow: 'hidden' },
  err: { backgroundColor: 'rgba(229,35,30,0.12)', borderColor: 'rgba(229,35,30,0.4)', borderWidth: 1, borderRadius: 12, padding: 10, marginBottom: 10 },
})

// ---- list primitives (settings-style rows, cover art, section titles) ----
export const Section = ({ children, action, onAction }: { children: string; action?: string; onAction?: () => void }) => <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 10, marginBottom: 10 }}><Text style={{ color: colors.text, fontSize: 20, fontWeight: '800', letterSpacing: -0.4 }}>{children}</Text>{action ? <Pressable onPress={onAction} hitSlop={10}><Text style={{ color: colors.red, fontWeight: '700', fontSize: 13 }}>{action}</Text></Pressable> : null}</View>

export function Cover({ uri, size = 64, radius = 12 }: { uri?: string | null; size?: number; radius?: number }) {
  return uri ? <Image source={{ uri }} style={{ width: size, height: size, borderRadius: radius, backgroundColor: colors.card2 }} />
    : <View style={{ width: size, height: size, borderRadius: radius, backgroundColor: colors.card2, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line }}><Image source={MARK} resizeMode="contain" style={{ width: size * 0.5, height: size * 0.48, opacity: 0.35 }} /></View>
}

export function Row({ icon, title, sub, right, onPress, lead, danger }: { icon?: keyof typeof Ionicons.glyphMap; title: string; sub?: string; right?: ReactNode; onPress?: () => void; lead?: ReactNode; danger?: boolean }) {
  const body = <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 13 }}>
    {lead ?? (icon ? <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.card2, alignItems: 'center', justifyContent: 'center' }}><Ionicons name={icon} size={19} color={danger ? colors.red : colors.text} /></View> : null)}
    <View style={{ flex: 1 }}><Text style={{ color: danger ? colors.red : colors.text, fontSize: 16, fontWeight: '600' }} numberOfLines={1}>{title}</Text>{sub ? <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2 }} numberOfLines={2}>{sub}</Text> : null}</View>
    {right ?? (onPress ? <Ionicons name="chevron-forward" size={18} color={colors.muted} /> : null)}
  </View>
  return onPress ? <Pressable onPress={() => { void Haptics.selectionAsync().catch(() => undefined); onPress() }} style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>{body}</Pressable> : body
}
export const Divider = () => <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.line }} />
export const Group = ({ children }: { children: ReactNode }) => <View style={{ backgroundColor: colors.card, borderRadius: 22, paddingHorizontal: 16, marginBottom: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line }}>{children}</View>

// Segmented filter pills.
export function Pills<T extends string>({ items, value, onChange }: { items: readonly (readonly [T, string])[]; value: T; onChange: (v: T) => void }) {
  return <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>{items.map(([k, label]) => <Pressable key={k} onPress={() => onChange(k)} style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 99, backgroundColor: value === k ? colors.text : colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line }}><Text style={{ color: value === k ? '#000' : colors.text, fontWeight: '700', fontSize: 13 }}>{label}</Text></Pressable>)}</View>
}

// Brand banner used behind the auth screens.
export function BannerHero({ children }: { children?: ReactNode }) {
  return <ImageBackground source={require('../../assets/banner.jpg')} resizeMode="cover" style={{ height: 250, justifyContent: 'flex-end' }}>
    <LinearGradient colors={['rgba(10,10,11,0.15)', 'rgba(10,10,11,0.75)', '#0a0a0b']} style={StyleSheet.absoluteFill} />
    {children}
  </ImageBackground>
}
