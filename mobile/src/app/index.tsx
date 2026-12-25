import { Redirect } from 'expo-router'
import { useSession } from '../lib/session'
import { Loading } from '../components/ui'

export default function Gate() {
  const { user, loading } = useSession()
  if (loading) return <Loading />
  return <Redirect href={user ? '/(tabs)' : '/(auth)/login'} />
}
