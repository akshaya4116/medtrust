# MedTrust – Preventing Essential Medicine Stockouts Before They Happen

## 1. Overview

MedTrust is a healthcare inventory coordination and medicine redistribution platform designed to help prevent essential medicine stockouts.

It connects hospitals through a centralized system where they can monitor medicine availability, identify surplus stock, request medicines from other hospitals and track transfers.

The goal is to improve medicine availability, reduce avoidable shortages and encourage better utilization of existing healthcare resources.

## 2. Problem Statement

Healthcare facilities may experience shortages of essential medicines even when the same medicines are available in surplus at nearby hospitals.

Limited visibility into inventory levels, delayed communication and the absence of an organized redistribution mechanism can make it difficult for hospitals to coordinate medicine availability.

MedTrust addresses this challenge by providing a shared platform for inventory visibility, medicine requests and hospital-to-hospital transfers.

## 3. Proposed Solution

MedTrust provides a centralized hospital network that supports:

- Hospital registration and verification.
- Medicine inventory management.
- Stock availability and surplus visibility.
- Hospital-to-hospital medicine requests.
- Medicine transfer management and tracking.
- Stockout risk monitoring and analytics.
- Notifications and activity monitoring.
- Role-based dashboards and access.

## 4. Key Features

### Hospital Management
- Register and manage healthcare facilities.
- Review hospital registration and verification status.
- Maintain hospital profiles and network information.

### Medicine Inventory
- Add and update medicine stock records.
- Monitor available quantities and stock levels.
- Maintain inventory update history.
- View medicine availability across the hospital network.

### Medicine Requests
- Allow hospitals to request medicines from other hospitals.
- Review incoming and outgoing requests.
- Accept or reject requests.
- Keep request information synchronized between participating hospitals.

### Transfer Tracking
- Track medicine transfers through different stages.
- Monitor transfer statuses.
- Visualize hospital-to-hospital routes through an interactive map.
- Display directional dotted routes to represent medicine movements.

### Stockout Monitoring and Analytics
- Monitor inventory levels and stockout risk indicators.
- View reports and inventory analytics.
- Support better-informed inventory and redistribution decisions.

### User and Role Management
- Provide role-based access for administrators, reviewers, hospitals and pharmacists.
- Maintain separate dashboards and permissions.
- Support hospital verification workflows.

## 5. How MedTrust Works

1. Hospitals register on the platform.
2. Hospital details are reviewed through the verification workflow.
3. Verified hospitals maintain their medicine inventory.
4. Hospitals can identify available or surplus medicines across the network.
5. A hospital requiring medicine creates a request.
6. The receiving hospital reviews and responds to the request.
7. Accepted requests proceed through the medicine transfer workflow.
8. Transfer progress is displayed through tracking and map visualization.
9. Inventory and activity information are updated as transfers are completed.

## 6. Technology Stack

The application uses a web-based frontend and backend architecture.

- Frontend: React, TypeScript, Vite
- Styling: Tailwind CSS
- Backend: Node.js, Express
- Database: SQLite
- Map visualization: Interactive map with OpenStreetMap tiles
- Deployment: Render
- Source control: Git and GitHub

## 7. Application Architecture

The frontend provides dashboards and interfaces for different user roles.

The backend handles application requests, user workflows, inventory operations and database interactions.

SQLite stores application data, while the map interface visualizes hospital locations and medicine transfer routes.

## 8. Assumptions and Scope

- The application is a prototype demonstrating hospital inventory coordination and medicine redistribution.
- Hospital and medicine records used for demonstration may be sample or simulated data.
- Hospital verification is represented through the application's review workflow; it does not independently establish legal accreditation or government authorization.
- Map routes represent simulated transfer visualization and are not live vehicle GPS tracking.
- Stockout indicators support inventory monitoring and should not be treated as guaranteed predictions of actual shortages.
- Real-world deployment would require integration with verified hospital systems, appropriate security controls and authorized healthcare data sources.

## 9. Security Considerations

- Role-based access is used to separate user responsibilities.
- Sensitive configuration values should be maintained through environment variables.
- API keys and credentials must not be committed to the public repository.
- Production deployment should use secure authentication, authorization and appropriate data protection measures.

## 10. Running the Project Locally

### Prerequisites

- Node.js and npm
- Git
- A GitHub account

### Installation

Clone the repository:

```bash
git clone https://github.com/akshaya4116/medtrust.git
```

Navigate to the project folder:

```bash
cd medtrust
```

Install dependencies:

```bash
npm install
```

Create the required environment configuration using the project's environment example file, if provided. Add the necessary values locally. Do not commit secrets.

Build the application:

```bash
npm run build
```

Start the backend using the configured project start command.

For the current deployment, the Render service runs:

```bash
npx tsx server.ts
```

Refer to the project's package configuration and environment requirements for the correct local development and startup commands.

## 11. Live Application

**Live Website:** https://medtrust-vxwz.onrender.com

**GitHub Repository:** https://github.com/akshaya4116/medtrust

## 12. Expected Impact

MedTrust aims to improve coordination between healthcare facilities by making medicine availability more visible and supporting structured redistribution.

By helping hospitals identify available stock and coordinate transfers, the platform demonstrates how technology can contribute to more efficient healthcare resource utilization.

---

**Project Name:** MedTrust  
**Challenge:** The Last-Mile Healthcare Crisis – Preventing Essential Medicine Stockouts Before They Happen
