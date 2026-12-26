import React, { useState } from 'react';
import { signInWithEmailAndPassword } from 'firebase/auth';
import { auth, db } from '../firebase';
import { useNavigate } from 'react-router-dom';
import { doc, getDoc } from 'firebase/firestore';
import { Eye, EyeOff, ArrowRight } from 'lucide-react';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [visible, setVisible] = useState(false);
  const navigate = useNavigate();

  const handleLogin = async (e) => {
    e.preventDefault();
    setIsLoading(true);
    setError('');
    
    try {
      const result = await signInWithEmailAndPassword(auth, email, password);
      const user = result.user;
      
      const userDocRef = doc(db, 'users', user.uid);
      const userDoc = await getDoc(userDocRef);
      
      if (!userDoc.exists() || userDoc.data().role !== 'admin') {
        setError('Access Denied. You do not have admin privileges.');
        auth.signOut();
      } else {
        navigate('/users');
      }
    } catch (err) {
      console.error(err);
      setError('Invalid email or password.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <main className="login min-h-dvh grid place-items-center p-4">
      <section className="w-full max-w-md bg-darkNavySurface rounded-2xl overflow-hidden border border-cardBorder shadow-2xl">
        <div className="pitch p-7 sm:p-9">
          <img src="/pitch.svg" width="48" alt="" className="mb-8"/>
          <div className="eyebrow">Admin portal</div>
          <h1 className="text-3xl font-bold mt-2">Lake Town Turf</h1>
        </div>
        <div className="p-6 sm:p-9">
        <h2 className="text-xl font-semibold mb-6">Sign in to your account</h2>
        {error && (
          <div role="alert" className="mb-4 p-3 bg-dangerRed/10 border border-dangerRed/50 rounded-lg text-dangerRed text-sm">
            {error}
          </div>
        )}
        
        <form onSubmit={handleLogin} className="space-y-4">
          <div>
            <label htmlFor="email" className="block text-sm font-medium text-textSecondary mb-1">Email</label>
            <input 
              id="email" type="email" autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full bg-darkNavy border border-cardBorder rounded-lg px-4 py-2.5 text-textPrimary focus:outline-none focus:border-primaryGreen transition-colors"
              placeholder="admin@example.com"
              required
            />
          </div>
          
          <div>
            <label htmlFor="password" className="block text-sm font-medium text-textSecondary mb-1">Password</label>
            <div className="relative">
            <input
              id="password" type={visible ? "text" : "password"} autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full bg-darkNavy border border-cardBorder rounded-lg px-4 py-2.5 text-textPrimary focus:outline-none focus:border-primaryGreen transition-colors"
              placeholder="Enter your password"
              required
            />
            <button type="button" className="absolute inset-y-0 right-0 px-4 text-textSecondary" aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible(!visible)}>
              {visible ? <EyeOff size={18}/> : <Eye size={18}/>}
            </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={isLoading}
            className="w-full h-12 mt-4 flex items-center justify-center space-x-2 bg-primaryGreen text-darkNavy font-semibold rounded-lg hover:bg-emerald-400 transition-colors disabled:opacity-50"
          >
            {isLoading ? (
              <div className="w-5 h-5 border-2 border-darkNavy border-t-transparent rounded-full animate-spin"></div>
            ) : (
              <><span>Sign in</span><ArrowRight size={18}/></>
            )}
          </button>
        </form>
      </div>
      </section>
    </main>
  );
}
