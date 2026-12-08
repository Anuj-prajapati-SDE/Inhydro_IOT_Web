import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import DashboardLayout from './layouts/DashboardLayout';
import LoginPage from './pages/Auth/LoginPage'
import ForgotPassword from './pages/Auth/ForgotPassword';
import AdminDashboard from './pages/AdminDashboard/AdminDashboard';
import SuperAdminDashboard from './pages/SuperAdminDashboard/SuperAdminDashboard';
import LiveMonitoring from './pages/LiveMonitoringPages/LiveMonitoring';
import DevicesPage from './pages/Devices/DevicesPage';
import AnalyticsPage from './pages/AnalyticsPages/AnalyticsPage';
import UserManagement from './pages/AdminDashboard/UserManagement';
import SettingsPage from './pages/SettingPages/SettingsPage';
import AdminManagement from './pages/SuperAdminDashboard/AdminManagement';
import UserDashboard from './pages/UserDashboard/UserDashboard';
import ProtectedRoute from './components/ProtectedRoute';
import ColdStorageSettings from './pages/SettingPages/components/ColdStorageSettings';
import AlmoraSettings from './pages/SettingPages/components/AlmoraSettings';
import Almora2Settings from './pages/SettingPages/components/Almora2Settings';
import MonitSettings from './pages/SettingPages/components/MonitSettings';
import PolyhouseSettings from './pages/SettingPages/components/PolyhouseSettings';
import FertigationSettings from './pages/SettingPages/components/FertigationSettings';
import Rp4iotSettings from './pages/SettingPages/components/Rp4iotSettings';
import AwasthiFarmSettings from './pages/SettingPages/components/AwasthiFarmSettings';
import ReetikaSettings from './pages/SettingPages/components/ReetikaSettings';
import BanarasSettings from './pages/SettingPages/components/BanarasSettings';

const SharedLayoutRoute = () => (
  <ProtectedRoute allowedAccountTypes={['superadmin', 'admin', 'user']}>
    <DashboardLayout />
  </ProtectedRoute>
);

function App() {
  return (
    <BrowserRouter>
      <Routes>
        {/* Auth */}
        <Route path="/login" element={<LoginPage />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        {/* ── Shared Dashboard Layout ── */}
        <Route element={<SharedLayoutRoute />}>
          <Route path="/dashboard" element={<ProtectedRoute allowedAccountTypes={['admin']}><AdminDashboard /></ProtectedRoute>} />
          <Route path="/user-dashboard" element={<ProtectedRoute allowedAccountTypes={['user']}><UserDashboard /></ProtectedRoute>} />
          <Route path="/superadmin-dashboard" element={<ProtectedRoute allowedAccountTypes={['superadmin']}><SuperAdminDashboard /></ProtectedRoute>} />

          {/* Shared Routes */}
          <Route path="/devices" element={<DevicesPage />} />
          <Route path="/monitoring" element={<LiveMonitoring />} />
          <Route path="/analytics" element={<AnalyticsPage />} />
          <Route path="/fertigation-settings" element={<ProtectedRoute allowedAccountTypes={['admin', 'superadmin']}><FertigationSettings /></ProtectedRoute>} />
          <Route path="/rp4iot-settings" element={<ProtectedRoute allowedAccountTypes={['admin', 'superadmin']}><Rp4iotSettings /></ProtectedRoute>} />
          <Route path="/awasthi-farm-settings" element={<ProtectedRoute allowedAccountTypes={['admin', 'superadmin']}><AwasthiFarmSettings /></ProtectedRoute>} />
          <Route path="/reetika-settings" element={<ProtectedRoute allowedAccountTypes={['admin', 'superadmin']}><ReetikaSettings /></ProtectedRoute>} />
          <Route path="/ritika-settings" element={<ProtectedRoute allowedAccountTypes={['admin', 'superadmin']}><ReetikaSettings /></ProtectedRoute>} />
          <Route path="/banaras-settings" element={<ProtectedRoute allowedAccountTypes={['admin', 'superadmin']}><BanarasSettings /></ProtectedRoute>} />
          <Route path="/cold-storage" element={<ProtectedRoute allowedAccountTypes={['admin', 'superadmin']}><ColdStorageSettings /></ProtectedRoute>} />
          <Route path="/almora-settings" element={<ProtectedRoute allowedAccountTypes={['admin', 'superadmin']}><AlmoraSettings /></ProtectedRoute>} />
          <Route path="/almora2-settings" element={<ProtectedRoute allowedAccountTypes={['admin', 'superadmin']}><Almora2Settings /></ProtectedRoute>} />
          <Route path="/monit-settings" element={<ProtectedRoute allowedAccountTypes={['admin', 'superadmin']}><MonitSettings /></ProtectedRoute>} />
          <Route path="/polyhouse-settings" element={<ProtectedRoute allowedAccountTypes={['admin', 'superadmin']}><PolyhouseSettings /></ProtectedRoute>} />
          <Route path="/settings" element={<SettingsPage />} />

          {/* Admin only */}
          <Route path="/users" element={<ProtectedRoute allowedAccountTypes={['superadmin', 'admin']}><UserManagement /></ProtectedRoute>} />
          {/* Superadmin only */}
          <Route path="/admins" element={<ProtectedRoute allowedAccountTypes={['superadmin']}><AdminManagement /></ProtectedRoute>} />
        </Route>

        {/* Default redirect */}
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
