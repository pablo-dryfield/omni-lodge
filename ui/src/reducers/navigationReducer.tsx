import { createSlice, PayloadAction } from "@reduxjs/toolkit";
import { NavigationState, NavigationPage } from "../types/general/NavigationState";
import { PAGE_SLUGS } from "../constants/pageSlugs";

export const baseNavigationPages: NavigationPage[] = [
  { name: "Message Center", path: "/message-center", slug: PAGE_SLUGS.messageCenter, icon: "assignmentTurnedIn" },
  { name: "Bookings", path: "/bookings", slug: PAGE_SLUGS.bookings, icon: 'eventAvailable' },
  { name: "Counters", path: "/counters", slug: PAGE_SLUGS.counters, icon: 'person' },
  { name: "Venue Numbers", path: "/venueNumbers", slug: PAGE_SLUGS.venueNumbers, icon: 'formatListNumbered' },
  { name: "Channel Numbers", path: "/channelNumbers", slug: PAGE_SLUGS.channelNumbers, icon: 'barChart' },
  { name: "Marketing", path: "/marketing", slug: PAGE_SLUGS.marketing, icon: 'barChart' },
  { name: "Social Media", path: "/social-media", slug: PAGE_SLUGS.socialMedia, icon: 'barChart' },
  { name: "Search Console", path: "/search-console", slug: PAGE_SLUGS.searchConsole, icon: 'barChart' },
  { name: "Affiliates", path: "/affiliates", slug: PAGE_SLUGS.affiliates, icon: 'barChart' },
  { name: "Partners", path: "/partners", slug: PAGE_SLUGS.partners, icon: 'barChart' },
  { name: "Requests", path: "/requests", slug: PAGE_SLUGS.requests, icon: 'assignmentTurnedIn' },
  { name: "Customer Enquiries", path: "/customer-enquiries", slug: PAGE_SLUGS.customerEnquiries, icon: 'assignmentTurnedIn' },
  { name: "Performance", path: "/performance", slug: PAGE_SLUGS.performance, icon: 'barChart' },
  { name: "Error Monitor", path: "/error-monitoring", slug: PAGE_SLUGS.errorMonitoring, icon: 'errorOutline' },
  { name: "Reviews", path: "/reviews", slug: PAGE_SLUGS.reviews, icon: 'star' },
  { name: "Competitors", path: "/competitors", slug: PAGE_SLUGS.competitors, icon: 'barChart' },
  { name: "Volunteer Progress", path: "/volunteer-progress", slug: PAGE_SLUGS.volunteerProgress, icon: 'star' },
  { name: "Staff Payment", path: "/pays", slug: PAGE_SLUGS.pays, icon: 'person' },
  { name: "Cerebro", path: "/cerebro", slug: PAGE_SLUGS.cerebro, icon: 'assignmentTurnedIn' },
  { name: "Scheduling", path: "/scheduling", slug: PAGE_SLUGS.scheduling, icon: 'calendarMonth' },
  { name: "Task Planner", path: "/assistant-manager-tasks", slug: PAGE_SLUGS.assistantManagerTasks, icon: 'assignmentTurnedIn' },
  { name: "Finance", path: "/finance", slug: PAGE_SLUGS.finance, icon: 'accountBalance' },
  { name: "Open Bar", path: "/open-bar", slug: PAGE_SLUGS.openBarControl, icon: 'barChart' },
  { name: "Reports", path: "/reports", slug: PAGE_SLUGS.reports, icon: 'person' },
  { name: "Settings", path: "/settings", slug: PAGE_SLUGS.settings, icon: 'settings' },
];

const initialState: NavigationState = {
  currentPage: "/",
  pages: baseNavigationPages,
};

const navigationSlice = createSlice({
  name: "navigation",
  initialState,
  reducers: {
    setCurrentPage: (state, action: PayloadAction<string>) => {
      state.currentPage = action.payload;
    },
    setPages: (state, action: PayloadAction<NavigationPage[]>) => {
      state.pages = action.payload;
    },
  },
});

export const { setCurrentPage, setPages } = navigationSlice.actions;
export default navigationSlice.reducer;
